import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createStop, haltingAgent, openRun, type Stop } from "../src/crew/night-loop.ts";
import { parseNightOptions } from "../src/crew/night-options.ts";
import { drive, realTools, type Setup, type Tools } from "../src/crew/night-setup.ts";
import { createQueue } from "../src/crew/queue.ts";
import { loadCrewTarget } from "../src/crew/target-config.ts";
import { recountRun } from "../src/recount.ts";
import { readRunLog, type LoggedEvent } from "../src/runlog.ts";
import { acquireDriverLock } from "../src/tools/driver-lock.ts";
import { createNightCrew, HOSTILE, LANGS } from "./fakes/fake-night.ts";

const root = mkdtempSync(join(tmpdir(), "night-"));
after(() => rmSync(root, { recursive: true, force: true }));

const projectDir = join(import.meta.dirname, "..");
const targetFile = join(projectDir, "targets/documenso.json");
const ignore = () => undefined;
const running: Stop = { stopped: () => false, signal: ignore, onSignal: ignore };

function runState(state: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(state, "run.json"), "utf8")) as Record<string, unknown>;
}

function setUp(extra: string[] = []) {
  const dir = mkdtempSync(join(root, "case-"));
  const made = createNightCrew();
  const argv = ["--target", targetFile, "--state", join(dir, "state"), "--runs", join(dir, "runs"), ...extra];
  const options = parseNightOptions(argv);
  assert.ok(options !== "help");
  const loaded = loadCrewTarget(targetFile, {});
  const { deps } = made.crew;
  const setup: Setup = {
    options,
    loaded: { ...loaded, config: { ...loaded.config, langs: LANGS }, crew: deps.target, catalogue: null },
    customers: deps.customers,
    limits: deps.limits,
  };
  const { git, github, sonar, render, runTargetCommand, sleep, now } = deps;
  const tools: Tools = {
    agent: made.crew.agent,
    git,
    github,
    sonar,
    render,
    runTargetCommand,
    sleep,
    now,
    renderPass: made.renderPass,
  };
  const lines: string[] = [];
  const io = { out: (line: string) => lines.push(line), err: (line: string) => lines.push(line) };
  const run = () => drive(setup, tools, io, running);
  return { ...made, dir, setup, tools, lines, run, state: options.stateDir, runs: options.runsDir };
}

function eventsOf(runs: string): LoggedEvent[] {
  const [runId = ""] = readdirSync(runs);
  return readRunLog(join(runs, runId, "night.jsonl")).events;
}

function dataOf(events: LoggedEvent[], kind: string): Record<string, unknown>[] {
  return events.filter((event) => event.kind === kind).map(({ data }) => data as Record<string, unknown>);
}

/** The kinds in order, without the step and handoff records and without repeats. */
function story(events: LoggedEvent[]): string[] {
  const records = (kind: string) => kind.startsWith("step-") || kind === "handoff";
  const kinds = events.map(({ kind }) => kind).filter((kind) => !records(kind));
  return kinds.filter((kind, index) => kind !== kinds[index - 1]);
}

function ledgerRows(state: string): string[] {
  const db = new DatabaseSync(join(state, "ledger.sqlite"));
  const rows = db.prepare("SELECT template_id, customer_id, status FROM pairs ORDER BY 1, 2").all();
  db.close();
  return rows.map((row) => Object.values(row).join(" "));
}

function everyText(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
    .join("\n");
}

test("a full night: one defect is fixed, one is guarded, and a second pass only checks", async () => {
  const night = setUp(["--hours", "0.5"]);
  assert.equal(await night.run(), 0);
  const events = eventsOf(night.runs);
  const firstPass = [
    "run-start",
    "pair-rendered",
    "hostile-checked",
    "finding",
    "pair-clean",
    "case-checked",
    "verdict",
    "fix-start",
    "fix-result",
    "pr-opened",
    "gate-result",
    "pr-merged",
    "queue-empty",
  ];
  // The invite item is judged first, so there are two verdicts around it.
  assert.deepEqual(story(events), [...firstPass, "hostile-checked", "case-checked", "queue-empty", "run-end"]);
  assert.equal(dataOf(events, "verdict").length, 2);
  const [fixStart] = dataOf(events, "fix-start");
  assert.match(String(fixStart?.["itemId"]), /^[0-9a-f]{16}$/);
  // Both passes end with an empty queue; the second finds every pair settled.
  assert.deepEqual(dataOf(events, "queue-empty"), [
    { rendered: 6, open: 6, settled: 0 },
    { rendered: 6, open: 0, settled: 6 },
  ]);
  const state = runState(night.state);
  assert.deepEqual([state["status"], state["pid"]], ["finished", process.pid]);
  assert.equal(events[0]?.runId, state["runId"]);
  const trace = readFileSync(join(night.state, "omega-trace", `${state["runId"]}.json`), "utf8");
  assert.match(trace, /"agentName":"Reporter"/);
  assert.equal(trace.includes("BEGIN DATA"), false);
  assert.equal(dataOf(events, "pair-rendered").length, 6);
  assert.deepEqual(dataOf(events, "run-end"), [{ reason: "deadline" }]);
  assert.deepEqual(
    dataOf(events, "case-checked").slice(2).map(({ pairs, settled, findings }) => [pairs, settled, findings]),
    [
      [3, 3, 0],
      [3, 3, 0],
    ],
  );
  assert.deepEqual(ledgerRows(night.state), [
    "invite missing-name clean",
    "invite no-name clean",
    "invite ordinary clean",
    "welcome missing-name fixed",
    "welcome no-name fixed",
    "welcome ordinary clean",
  ]);
  assert.match(night.lines.at(-1) ?? "", /^Report: .*report\.md$/);

  // Privacy: the hostile customer is reported only in the private folder.
  const privateFile = readFileSync(join(night.state, "private/hostile-findings.jsonl"), "utf8");
  assert.match(privateFile, /secret-evil/);
  const shared = [
    everyText(night.runs),
    everyText(join(night.state, "prompts")),
    readFileSync(join(night.state, "queue.json"), "utf8"),
    ...night.prompts,
  ].join("\n");
  for (const secret of [HOSTILE.id, "secret-evil", "Zed ", "becomes a link", "no-auto-link"]) {
    assert.equal(shared.includes(secret), false, secret);
  }
  assert.match(everyText(night.runs), /hostile checks passed, [1-9]\d* kinds? of finding held for private review/);
  assert.match(everyText(night.runs), /> All quiet\./);
});

function runDirOf(runs: string): string {
  const [runId = ""] = readdirSync(runs);
  return join(runs, runId);
}

test("a night leaves the report email beside the report, and prints its path", async () => {
  const night = setUp(["--once"]);
  assert.equal(await night.run(), 0);
  const runDir = runDirOf(night.runs);
  for (const name of ["report.md", "report.html", "report.txt"]) {
    assert.ok(existsSync(join(runDir, name)), name);
  }
  assert.ok(night.lines.includes(`Report email: ${join(runDir, "report.html")}`));
  assert.equal(dataOf(eventsOf(night.runs), "crew-error").length, 0);
});

test("a failing report email costs the night neither its report, its end nor its exit code", async () => {
  const night = setUp(["--once"]);
  const agentRun = night.tools.agent.run;
  night.tools.agent.run = async (request) => {
    // A folder where the email belongs, so that writing it fails.
    if (basename(request.cwd) === "reporter") mkdirSync(join(runDirOf(night.runs), "report.html"));
    return agentRun(request);
  };
  // The email asks for the customers after the report is written: keep the report of that moment.
  const { customers } = night.setup;
  let before = "";
  Object.defineProperty(night.setup, "customers", {
    get() {
      const [runId] = readdirSync(night.runs);
      const path = join(night.runs, runId ?? "", "report.md");
      if (runId && existsSync(path)) before = readFileSync(path, "utf8");
      return customers;
    },
  });

  assert.equal(await night.run(), 0);
  const report = readFileSync(join(runDirOf(night.runs), "report.md"), "utf8");
  assert.match(report, /^# Morning report/);
  assert.equal(report, before);
  assert.equal(runState(night.state)["status"], "finished");
  assert.match(night.lines.at(-1) ?? "", /^Report: .*report\.md$/);
  assert.ok(night.lines.some((line) => line.includes("EISDIR") && line.includes(night.dir)));

  const events = eventsOf(night.runs);
  assert.deepEqual(dataOf(events, "crew-error"), [
    { where: "report email", message: "The report email was not written (EISDIR)" },
  ]);
  assert.deepEqual(events.slice(-2).map(({ kind }) => kind), ["run-end", "crew-error"]);
  const recount = recountRun({ events, skippedLines: [] }, report, 0, [HOSTILE.id]);
  assert.equal(recount.checks.find(({ name }) => name === "report-matches-log")?.ok, true);
  assert.equal(recount.eventsAfterEnd, 1);
});

test("an unfinished run is resumed, and the item in progress comes first", async () => {
  const night = setUp(["--once"]);
  night.full.cases = ["welcome"];
  const now = night.tools.now();
  const first = openRun({ stateDir: night.state, hours: 1, dryRun: false, now });
  night.crew.scripts.judge = () => {
    throw new Error("died");
  };
  await night.run();
  const queue = createQueue(join(night.state, "queue.json"));
  const [queued] = queue.all();
  assert.ok(queued);
  queue.markStarted(queued.id);
  // As a kill would have left it.
  writeFileSync(join(night.state, "run.json"), JSON.stringify({ ...first.state, pid: 1 }));
  night.crew.scripts.judge = ({ cwd }) =>
    night.crew.verdict({ verdict: "deliberate", file: "a.ts", line: 1, reason: "meant" }, cwd);
  const before = eventsOf(night.runs).length;
  await night.run();

  const events = eventsOf(night.runs).slice(before);
  assert.equal(events[0]?.kind, "run-resume");
  assert.equal(events[0]?.runId, first.state.runId);
  const kinds = story(events);
  assert.ok(kinds.indexOf("verdict") < kinds.indexOf("case-checked"), kinds.join());
  assert.deepEqual(runState(night.state), { ...first.state, pid: process.pid, status: "finished" });
  assert.deepEqual(createQueue(join(night.state, "queue.json")).all(), []);
});

test("a dry run judges, and touches neither the ledger, the queue nor GitHub", async () => {
  const night = setUp(["--dry-run"]);
  night.full.blocked = ["ordinary"];
  assert.equal(await night.run(), 0);
  const events = eventsOf(night.runs);
  assert.match(events[0]?.runId ?? "", /^dry-/);
  assert.equal(dataOf(events, "verdict").length, 4);
  assert.deepEqual(dataOf(events, "run-end"), [{ reason: "dry-run" }]);
  assert.equal(existsSync(join(night.state, "ledger.sqlite")), false);
  assert.equal(existsSync(join(night.state, "queue.json")), false);
  assert.equal(existsSync(join(night.state, "dry-run/queue.json")), false);
  assert.equal(existsSync(join(night.state, "dry-run/private/hostile-findings.jsonl")), true);
  assert.equal(night.crew.git.calls.push, 0);
  assert.deepEqual(Object.values(night.crew.github.calls).filter((count) => count > 0), []);
  assert.match(night.lines[0] ?? "", /^item \| case \| rule/);
  assert.ok(night.lines.some((line) => line.includes("| guarded-by-caller |")));
  assert.ok(night.lines.some((line) => line.includes("| needs-person |")));
});

test("a stop signal marks the run stopped, exits 75 and the next start resumes", async () => {
  const night = setUp(["--once"]);
  const codes: number[] = [];
  const stop = createStop({ kill: async () => undefined, exit: (code) => codes.push(code) });
  night.tools.renderPass = async (outFile, options) => {
    stop.signal();
    assert.equal(runState(night.state)["status"], "stopped");
    return night.renderPass(outFile, { ...options, cases: [] });
  };
  assert.equal(await drive(night.setup, night.tools, { out: ignore, err: ignore }, stop), 75);
  assert.equal(dataOf(eventsOf(night.runs), "run-end").length, 0);
  assert.equal(runState(night.state)["status"], "stopped");
  assert.deepEqual(codes, [75]);

  night.tools.renderPass = night.renderPass;
  assert.equal(await night.run(), 0);
  assert.equal(dataOf(eventsOf(night.runs), "run-resume").length, 1);
  assert.equal(runState(night.state)["status"], "finished");
});

test("a signal does not undo a finished run, and one that came early is not lost", () => {
  const stateDir = mkdtempSync(join(root, "status-"));
  const run = openRun({ stateDir, hours: 1, dryRun: false, now: new Date() });
  assert.equal(runState(stateDir)["status"], "running");
  run.finish();
  run.halt();
  assert.equal(runState(stateDir)["status"], "finished");
  const stop = createStop({ kill: async () => undefined, exit: ignore });
  stop.signal();
  let told = false;
  stop.onSignal(() => {
    told = true;
  });
  assert.equal(told, true);
});

test("the first signal stops the agent and exits 75, the second exits at once", async () => {
  const codes: number[] = [];
  let killed = 0;
  const stop = createStop({
    kill: async () => {
      killed += 1;
    },
    exit: (code) => codes.push(code),
  });
  stop.signal();
  stop.signal();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stop.stopped(), true);
  assert.equal(killed, 1);
  assert.deepEqual(codes, [75, 75]);
});

test("after a stop no agent run returns", async () => {
  let stopped = false;
  let runs = 0;
  const agent = haltingAgent(
    {
      async run() {
        runs += 1;
        stopped = true;
        throw new Error("killed");
      },
    },
    () => stopped,
  );
  let returned = false;
  const request = { cwd: ".", promptFile: "p", mode: "build", timeoutSec: 1, maxRequests: 1, runDir: "r" } as const;
  const settle = () => {
    returned = true;
  };
  const later = () => new Promise((resolve) => setImmediate(resolve));
  void agent.run(request).then(settle, settle);
  await later();
  void agent.run(request).then(settle, settle);
  await later();
  assert.equal(returned, false);
  assert.equal(runs, 1);
});

test("the real tools are built from the target and AGENT_CMD", () => {
  const { setup } = setUp();
  setup.loaded = loadCrewTarget(targetFile, {});
  assert.throws(() => realTools(setup, {}), /AGENT_CMD/);
  const tools = realTools(setup, { AGENT_CMD: "agent" });
  assert.ok(tools.now() instanceof Date);
  assert.equal(typeof tools.renderPass, "function");
});

function runCli(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: unknown; out: string }> {
  return new Promise((resolve) => {
    const options = { cwd: projectDir, env: { ...process.env, ...env }, timeout: 60_000 };
    execFile(process.execPath, ["src/night.ts", ...args], options, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, out: `${stdout}${stderr}` });
    });
  });
}

test("night.ts prints its options, and exits 2 on a wrong one", async () => {
  const help = await runCli(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.out, /--pass-minutes/);
  const wrong = await runCli(["--nope"]);
  assert.equal(wrong.code, 2);
  assert.match(wrong.out, /--nope/);
  const missing = await runCli(["--target", targetFile], { AGENT_CMD: "" });
  assert.equal(missing.code, 2);
  assert.match(missing.out, /AGENT_CMD/);
  const invalid = await runCli(["--target", targetFile], { AGENT_CMD: "[1]" });
  assert.equal(invalid.code, 2);
  const customers = join(root, "customers.json");
  writeFileSync(customers, "{");
  const broken = await runCli(["--target", targetFile, "--customers", customers], { AGENT_CMD: "agent" });
  assert.equal(broken.code, 2);
  assert.match(broken.out, /customer file/);
});

/** A real driver whose passes fail for want of a target clone, so nothing leaves the machine. */
async function signalled(state: string, runs: string, signal: NodeJS.Signals): Promise<number | null> {
  const args = ["src/night.ts", "--target", targetFile, "--state", state, "--runs", runs];
  const env = { ...process.env, AGENT_CMD: "agent", TARGET_REPO: join(state, "no-clone") };
  const child = spawn(process.execPath, args, { cwd: projectDir, env, stdio: "ignore" });
  const closed = once(child, "close", { signal: AbortSignal.timeout(60_000) });
  const isRunning = () => {
    if (!existsSync(join(state, "run.json"))) return false;
    const { pid, status } = runState(state);
    return pid === child.pid && status === "running";
  };
  try {
    const deadline = Date.now() + 60_000;
    while (!isRunning()) {
      assert.ok(Date.now() < deadline, "the driver did not start");
      await sleep(50);
    }
    child.kill(signal);
    const [code] = await closed;
    return code as number | null;
  } finally {
    child.kill("SIGKILL");
  }
}

test("night.ts exits 75 on SIGTERM and SIGINT, leaving a run that is resumed", { timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(root, "signal-"));
  const [state, runs] = [join(dir, "state"), join(dir, "runs")];
  assert.equal(await signalled(state, runs, "SIGTERM"), 75);
  const first = runState(state);
  assert.equal(first["status"], "stopped");
  assert.equal(await signalled(state, runs, "SIGINT"), 75);
  const second = runState(state);
  assert.deepEqual([second["runId"], second["status"]], [first["runId"], "stopped"]);
  assert.notEqual(second["pid"], first["pid"]);
});

test("night.ts exits 75 when another crew drives the state folder", async () => {
  const state = mkdtempSync(join(root, "locked-"));
  const lock = acquireDriverLock(state);
  const args = ["--target", targetFile, "--state", state, "--runs", join(root, "locked-runs")];
  const result = await runCli(args, { AGENT_CMD: "agent" });
  lock.release();
  assert.equal(result.code, 75);
  assert.match(result.out, /Another driver is running/);
});
