import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";
import { loadCustomers, type Customer } from "../customers.ts";
import { openLedger, type Ledger } from "../ledger.ts";
import { writeReportEmail } from "../report-files.ts";
import { createRunLog, type RunLog } from "../runlog.ts";
import { renderTarget } from "../target.ts";
import { createAgent, killOrphanAgent, parseAgentCommand, type Agent } from "../tools/agent.ts";
import { DriverLockedError } from "../tools/driver-lock.ts";
import { createGit } from "../tools/git.ts";
import { createGitHub } from "../tools/github.ts";
import { createPatientAgent, withProgress } from "../tools/patient-agent.ts";
import { createRenderCases } from "../tools/render.ts";
import { createSonar } from "../tools/sonar.ts";
import { createTargetCommand } from "../tools/target-command.ts";
import { bootCrew, type Crew } from "./boot.ts";
import { createStop, haltingAgent, openRun, runNight, STOPPED_EXIT, type Stop } from "./night-loop.ts";
import { HELP, parseNightOptions, readLimits, type NightOptions } from "./night-options.ts";
import { createCrewAgents, type RunAs } from "./omega-agents.ts";
import { openPassRecord } from "./pass-record.ts";
import { dryDir, logError, type DryRow, type Night } from "./pass.ts";
import { createQueue } from "./queue.ts";
import { writeReport } from "./reporter.ts";
import type { RenderPass } from "./sender.ts";
import { loadCrewTarget, type LoadedTarget } from "./target-config.ts";
import type { CrewDeps, CrewLimits } from "./types.ts";

const USAGE_EXIT = 2;

export type Setup = {
  options: NightOptions;
  loaded: LoadedTarget;
  customers: Customer[];
  limits: CrewLimits;
};

/** Everything that reaches outside the crew, so that a test can stand in for it. */
export type Tools = Pick<
  CrewDeps,
  "git" | "github" | "sonar" | "render" | "runTargetCommand" | "sleep" | "now"
> & { agent: Agent; renderPass: RenderPass };

export type Io = { out: (line: string) => void; err: (line: string) => void };

function workDir({ stateDir, dryRun }: NightOptions): string {
  return dryRun ? dryDir(stateDir) : stateDir;
}

export function realTools(setup: Setup, env: NodeJS.ProcessEnv): Tools {
  const { options, loaded } = setup;
  const { config, crew } = loaded;
  const command = parseAgentCommand(env["AGENT_CMD"]);
  return {
    agent: createAgent({ command, stateDir: options.stateDir, env }),
    git: createGit({
      repoPath: config.repoPath,
      remote: loaded.remote,
      baseBranch: crew.baseBranch,
      links: loaded.links,
    }),
    github: createGitHub({ repo: crew.forkRepo, baseBranch: crew.baseBranch, checkName: loaded.checkName }),
    sonar: createSonar({ projectKey: loaded.sonarProjectKey }),
    render: createRenderCases(config, options.customersPath, workDir(options)),
    renderPass: (outFile, renderOptions) =>
      renderTarget(config, options.customersPath, outFile, renderOptions),
    runTargetCommand: createTargetCommand({ nodeBinary: crew.nodeBinary, env }),
    sleep: (ms) => sleep(ms),
    now: () => new Date(),
  };
}

/** A dry run reads what was decided and decides nothing for good. */
function dryLedger(path: string): Ledger {
  const ledger = openLedger(existsSync(path) ? path : ":memory:");
  return {
    ...ledger,
    settle() {
      // Nothing is written.
    },
  };
}

function dryTable(rows: DryRow[]): string[] {
  const lines = rows.map(({ item, verdict, at, seconds, costUsd }) => {
    const cost = costUsd === null ? "unknown" : `$${costUsd.toFixed(4)}`;
    const customers = item.customers.join(",");
    const cells = [item.id, item.caseId, item.rule, item.field ?? "none", customers, verdict, at];
    return [...cells, `${seconds}s`, cost].join(" | ");
  });
  const heading = "item | case | rule | field | customers | verdict | file and line | seconds | cost";
  return [heading, ...lines];
}

type Session = { setup: Setup; tools: Tools; io: Io; stop: Stop; crew: Crew };

type Run = { log: RunLog; ledger: Ledger; runId: string; startedAt: string; deadline: number };

/** The agent as the night uses it: reporting while it runs and, for items, waiting out a quota. */
function agents({ tools, stop }: Session, { log, deadline }: Run): { plain: Agent; patient: Agent } {
  const halting = haltingAgent(tools.agent, stop.stopped);
  const plain = withProgress(halting, (seconds) => log.event("agent-progress", { seconds }));
  const patient = createPatientAgent(plain, {
    sleep: tools.sleep,
    deadline,
    now: () => tools.now().getTime(),
    onWait: (data) => log.event("agent-waiting", data),
  });
  return { plain, patient };
}

/** The Omega agents of the run, all writing into the run's one trace. */
function crewAgents(agent: Agent, stateDir: string, { log, runId }: Run): RunAs {
  const traceFile = join(stateDir, "omega-trace", `${runId}.json`);
  return createCrewAgents(agent, traceFile, (error) => logError(log, "omega-trace", error));
}

function createNight(session: Session, run: Run, agent: Agent): Night {
  const { setup, tools, stop, crew } = session;
  const { options, loaded, customers, limits } = setup;
  const stateDir = workDir(options);
  const { log, ledger, deadline } = run;
  const { git, github, sonar, render, runTargetCommand, sleep: pause, now } = tools;
  const deps: CrewDeps = {
    target: loaded.crew,
    limits,
    customers,
    stateDir,
    runAs: crewAgents(agent, stateDir, run),
    git,
    github,
    sonar,
    render,
    runTargetCommand,
    log,
    ledger,
    sleep: pause,
    now,
  };
  return {
    deps,
    journal: crew.journal,
    queue: createQueue(join(stateDir, "queue.json")),
    config: loaded.config,
    catalogue: loaded.catalogue,
    renderPass: tools.renderPass,
    maxItems: options.maxItems,
    ...(options.cases && { cases: options.cases }),
    ...(options.once && !options.dryRun && { record: openPassRecord(stateDir) }),
    dryRun: options.dryRun,
    deadline,
    stopped: stop.stopped,
  };
}

/** The report is written by now, so a failing email is noted and costs the night nothing. */
function writeEmailSafely({ setup, io }: Session, log: RunLog, runDir: string): void {
  try {
    const { html } = writeReportEmail(runDir, setup.customers);
    io.out(`Report email: ${html}`);
  } catch (error) {
    io.err(inspect(error));
    // The log is published, and the error's message can hold a folder path.
    const { code, name } = error as NodeJS.ErrnoException;
    const message = `The report email was not written (${code ?? name})`;
    log.event("crew-error", { where: "report email", message });
  }
}

async function runSession(session: Session): Promise<void> {
  const { setup, tools, io, stop } = session;
  const { options, loaded, limits } = setup;
  const { hours, dryRun, once, passMinutes, runsDir } = options;
  const stateDir = workDir(options);
  const { state, resumed, finish, halt } = openRun({ stateDir, hours, dryRun, now: tools.now() });
  stop.onSignal(halt);
  const { runId, startedAt } = state;
  const log = createRunLog(join(runsDir, runId), runId, "night.jsonl");
  log.event(resumed ? "run-resume" : "run-start", { target: loaded.crew.name, hours });
  const ledgerPath = join(options.stateDir, "ledger.sqlite");
  const ledger = dryRun ? dryLedger(ledgerPath) : openLedger(ledgerPath);
  try {
    const run = { log, ledger, runId, startedAt, deadline: Date.parse(state.deadline) };
    const { plain, patient } = agents(session, run);
    const night = createNight(session, run, patient);
    const plan = { once, passMs: passMinutes * 60_000, resumed };
    const { reason, rows } = await runNight(night, plan);
    // Stopped by a signal: the run stays unfinished, so the next start goes on with it.
    if (reason === "stopped") return;
    log.event("run-end", { reason });
    if (dryRun) for (const line of dryTable(rows)) io.out(line);
    const { maxRequests } = limits;
    const runAs = crewAgents(plain, stateDir, run);
    const input = { runAs, log, ledger, runsDir, runId, stateDir, startedAt, maxRequests };
    const report = await writeReport(input);
    writeEmailSafely(session, log, join(runsDir, runId));
    finish();
    io.out(`Report: ${report}`);
  } finally {
    ledger.close();
  }
}

/** Locks the state folder and runs one night. Returns the exit code: 0 only after a clean end. */
export async function drive(setup: Setup, tools: Tools, io: Io, stop: Stop): Promise<number> {
  mkdirSync(workDir(setup.options), { recursive: true });
  let crew: Crew;
  try {
    crew = await bootCrew(setup.options.stateDir);
  } catch (error) {
    if (!(error instanceof DriverLockedError)) throw error;
    io.err(error.message);
    return STOPPED_EXIT;
  }
  try {
    await runSession({ setup, tools, io, stop, crew });
    return stop.stopped() ? STOPPED_EXIT : 0;
  } finally {
    crew.release();
  }
}

function prepare(options: NightOptions, env: NodeJS.ProcessEnv): { setup: Setup; tools: Tools } {
  const setup = {
    options,
    loaded: loadCrewTarget(options.target, env),
    customers: loadCustomers(options.customersPath),
    limits: readLimits(env),
  };
  return { setup, tools: realTools(setup, env) };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const io: Io = { out: (line) => console.log(line), err: (line) => console.error(line) };
  let prepared: ReturnType<typeof prepare>;
  try {
    const options = parseNightOptions(argv);
    if (options === "help") {
      io.out(HELP);
      return 0;
    }
    prepared = prepare(options, env);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return USAGE_EXIT;
  }
  const { setup, tools } = prepared;
  const stop = createStop({
    kill: () => killOrphanAgent(setup.options.stateDir),
    exit: (code) => process.exit(code),
  });
  for (const name of ["SIGTERM", "SIGINT"] as const) process.on(name, () => stop.signal());
  return drive(setup, tools, io, stop);
}
