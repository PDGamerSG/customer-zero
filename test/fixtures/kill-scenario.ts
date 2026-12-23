// The scenario of `test/kill.test.ts`: a crew is killed in the middle of a fix and started again.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { slotDir } from "../../src/crew/item.ts";
import { readRunLog, type LoggedEvent } from "../../src/runlog.ts";
import { FIXED_FILE } from "../fakes/fake-render.ts";
import { createTarget, customers, item, limits } from "../fakes/fake-work.ts";
import type { ChildConfig } from "./crew-child.ts";
import { killLine, restartLine, startLine, stepLines } from "./kill-story.ts";

const WAIT_MS = 60_000;
const POLL_MS = 50;
const PROJECT_DIR = join(import.meta.dirname, "..", "..");
const HALF_EDIT = "half edit\n";

export type KillFacts = {
  firstPid: number;
  secondPid: number;
  /** The agent that outlived the first crew. */
  agentPid: number;
  textAtKill: string;
  events: LoggedEvent[];
  pullRequests: number;
  finalFile: string;
};
export type ScenarioOptions = { onStep?: (text: string) => void };

/** A process, or with a negative id a process group. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function textOf(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/** The agent that a crew has written down as running, if there is one. */
function recordedAgent(pidFile: string): number | null {
  const text = textOf(pidFile);
  return text === "" ? null : (JSON.parse(text) as { pid: number }).pid;
}

async function waitFor(done: () => boolean, problem: () => string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!done()) {
    if (Date.now() >= deadline) throw new Error(problem());
    await sleep(POLL_MS);
  }
}

/** The folder of one run, and the processes that work in it. */
function createStage() {
  const root = mkdtempSync(join(tmpdir(), "plug-"));
  const slowFlag = join(root, "slow");
  const pidFile = join(root, "state", "agent.pid.json");
  // Without the machine's git settings, here and in the crew.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    FAKE_AGENT_SLOW_FLAG: slowFlag,
  };
  const crews: { child: ChildProcess; closed: Promise<unknown[]> }[] = [];
  /** Process groups of the agents, which are not children of this process. */
  const agents = new Set<number>();

  return {
    root,
    slowFlag,
    pidFile,
    agents,
    git(cwd: string, ...args: string[]): string {
      const author = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
      return execFileSync("git", [...author, ...args], { cwd, env, encoding: "utf8", stdio: "pipe" });
    },
    startCrew(configPath: string) {
      const child = spawn(process.execPath, ["test/fixtures/crew-child.ts", configPath], {
        cwd: PROJECT_DIR,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const output = { stdout: "", stderr: "" };
      child.stdout.on("data", (chunk: Buffer) => (output.stdout += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (output.stderr += chunk.toString()));
      const closed = once(child, "close", { signal: AbortSignal.timeout(WAIT_MS) });
      crews.push({ child, closed });
      return { child, output, closed };
    },
    async cleanUp(): Promise<void> {
      for (const { child } of crews) child.kill("SIGKILL");
      await Promise.allSettled(crews.map(({ closed }) => closed));
      const recorded = recordedAgent(pidFile);
      if (recorded !== null) agents.add(recorded);
      for (const pid of agents) {
        if (alive(-pid)) process.kill(-pid, "SIGKILL");
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}
type Stage = ReturnType<typeof createStage>;

/** A bare remote and the crew's clone of it, holding the broken template. */
function createRepositories({ root, git }: Stage) {
  const remotePath = join(root, "remote.git");
  const repoPath = join(root, "clone");
  git(root, "init", "-q", "--bare", "-b", "main", remotePath);
  git(root, "clone", "-q", remotePath, repoPath);
  git(repoPath, "symbolic-ref", "HEAD", "refs/heads/main");
  mkdirSync(dirname(join(repoPath, FIXED_FILE)), { recursive: true });
  writeFileSync(join(repoPath, FIXED_FILE), "broken\n");
  git(repoPath, "add", "-A");
  git(repoPath, "commit", "-q", "-m", "template");
  git(repoPath, "push", "-q", "origin", "main");
  return { remotePath, repoPath };
}

function createConfig(stage: Stage): ChildConfig {
  const testFileCommand =
    `test -f packages/email/tests/{file} && grep -q finished ${FIXED_FILE}` +
    ` || { echo "customer-zero: greeting has a name"; exit 1; }`;
  const { root } = stage;
  return {
    ...createRepositories(stage),
    stateDir: join(root, "state"),
    logDir: join(root, "log"),
    runId: "kill-run",
    ledgerPath: join(root, "ledger.sqlite"),
    target: {
      ...createTarget(join(root, "slots")),
      nodeBinary: process.execPath,
      testFileCommand,
      testCommand: "true",
    },
    limits,
    customers,
    item,
  };
}

type Night = { config: ChildConfig; configPath: string; logPath: string };

function prepare(stage: Stage): Night {
  const config = createConfig(stage);
  const configPath = join(stage.root, "config.json");
  writeFileSync(configPath, JSON.stringify(config));
  writeFileSync(stage.slowFlag, "");
  return { config, configPath, logPath: join(config.logDir, `${config.runId}.jsonl`) };
}

/** Starts the crew and kills it once the agent has written half of its fix. */
async function cutTheFix(stage: Stage, { config, configPath, logPath }: Night, tell: (text: string) => void) {
  const edited = join(slotDir(config.target, item.id), FIXED_FILE);
  const first = stage.startCrew(configPath);
  const said = () => `${first.output.stderr}${first.output.stdout}`;
  const firstPid = first.child.pid as number;
  tell(startLine(firstPid));
  await waitFor(
    () => {
      if (first.child.exitCode !== null) throw new Error(`The crew stopped: ${said()}`);
      return textOf(edited) === HALF_EDIT && existsSync(stage.pidFile);
    },
    () => `No half edit: ${said()}`,
  );
  const agentPid = recordedAgent(stage.pidFile) as number;
  stage.agents.add(agentPid);
  const textAtKill = textOf(edited);
  first.child.kill("SIGKILL");
  await first.closed;
  for (const line of stepLines(readRunLog(logPath).events)) tell(line);
  tell(killLine(textAtKill));
  return { firstPid, agentPid, textAtKill };
}

/** Starts the crew again and waits for it to finish the item. */
async function goOn(stage: Stage, { configPath, logPath }: Night, agentPid: number, tell: (text: string) => void) {
  rmSync(stage.slowFlag);
  const before = readRunLog(logPath).events.length;
  const second = stage.startCrew(configPath);
  const secondPid = second.child.pid as number;
  tell(restartLine(secondPid));
  const [code] = await second.closed;
  if (code !== 0) throw new Error(`The second crew failed: ${second.output.stderr}`);
  await waitFor(
    () => !alive(agentPid),
    () => "The orphaned agent is still running",
  );
  const { events } = readRunLog(logPath);
  for (const line of stepLines(events.slice(before))) tell(line);
  return { secondPid, events };
}

/** Runs the scenario once. Its processes and its folder are gone when it returns or throws. */
export async function runKillScenario({ onStep }: ScenarioOptions = {}): Promise<KillFacts> {
  const tell = (text: string) => onStep?.(text);
  const stage = createStage();
  try {
    const night = prepare(stage);
    const cut = await cutTheFix(stage, night, tell);
    const ended = await goOn(stage, night, cut.agentPid, tell);
    const pullRequests = ended.events.filter(({ kind }) => kind === "pr-opened").length;
    const branch = `customer-zero/${item.id}`;
    const finalFile = stage.git(night.config.remotePath, "show", `${branch}:${FIXED_FILE}`);
    return { ...cut, ...ended, pullRequests, finalFile };
  } finally {
    await stage.cleanUp();
  }
}
