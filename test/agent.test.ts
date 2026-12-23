import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createAgent, killOrphanAgent, parseAgentCommand } from "../src/tools/agent.ts";
import type { AgentRequest } from "../src/tools/agent.ts";

const dir = mkdtempSync(join(tmpdir(), "agent-"));
/** Every process a test starts, so none is left behind when one fails. */
const started: number[] = [];
after(() => {
  for (const pid of started) {
    if (alive(pid)) process.kill(pid, "SIGKILL");
  }
  rmSync(dir, { recursive: true, force: true });
});

/** Does what FAKE_AGENT_DO says, which is JSON. */
const script = join(dir, "fake-agent.cjs");
writeFileSync(
  script,
  `const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const todo = JSON.parse(process.env.FAKE_AGENT_DO ?? "{}");
const out = process.env.TIRION_RUN_DIR;
for (const [name, text] of Object.entries(todo.files ?? {})) writeFileSync(join(out, name), text);
writeFileSync(join(out, "seen.json"), JSON.stringify({ args: process.argv.slice(2), env: process.env }));
process.stdout.write("working");
process.stderr.write(todo.stderr ?? "");
if (todo.grandchild) {
  const code = "process.on('SIGTERM', () => {});"
    + "require('node:fs').writeFileSync(process.argv[1], String(process.pid));"
    + "setInterval(() => {}, 1000);";
  const file = join(out, "grandchild.pid");
  spawn(process.execPath, ["-e", code, file], { stdio: "inherit" });
  const wait = setInterval(() => {
    if (!require("node:fs").existsSync(file)) return;
    clearInterval(wait);
    if (!todo.sleep) process.exit(0);
  }, 20);
}
if (todo.sleep) setInterval(() => {}, 1000);
else if (!todo.grandchild) process.exitCode = todo.exit ?? 0;
`,
);

let runs = 0;

function setUp(todo: object, extra: NodeJS.ProcessEnv = {}) {
  runs += 1;
  const stateDir = join(dir, `state-${runs}`);
  const runDir = join(dir, `run-${runs}`);
  const agent = createAgent({
    command: [process.execPath, script],
    stateDir,
    env: { PATH: process.env.PATH, FAKE_AGENT_DO: JSON.stringify(todo), ...extra },
    killGraceMs: 300,
    hardTimeoutExtraMs: 3000,
  });
  const request: AgentRequest = {
    cwd: dir,
    promptFile: join(dir, "prompt.md"),
    mode: "build",
    timeoutSec: 30,
    maxRequests: 7,
    runDir,
  };
  return { agent, request, stateDir, runDir, pidFile: join(stateDir, "agent.pid.json") };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(done: () => boolean): Promise<void> {
  for (let tries = 0; !done(); tries += 1) {
    assert.ok(tries < 500, "timed out waiting");
    await sleep(20);
  }
}

function grandchildOf(runDir: string): number {
  const pid = Number(readFileSync(join(runDir, "grandchild.pid"), "utf8"));
  started.push(pid);
  return pid;
}

function sleeper() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    detached: true,
    stdio: "ignore",
  });
  started.push(child.pid as number);
  return child;
}

function writePidFile(stateDir: string, content: unknown): string {
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, "agent.pid.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

const result = {
  session_id: "sess_x",
  exit_code: 0,
  exit_classification: "success",
  final_text: "done, though a rate limit was mentioned",
  outcome: { status: "completed" },
  usage: { session: { estimated_usd_micros: 491707 }, turn: { estimated_usd_micros: 1 } },
};

test("reads the result, cost and session of a good run", async () => {
  const { agent, request, runDir, pidFile } = setUp({
    files: { "result.json": JSON.stringify(result) },
  });
  assert.deepEqual(await agent.run(request), {
    exitCode: 0,
    timedOut: false,
    resultFile: join(runDir, "result.json"),
    sessionId: "sess_x",
    costUsd: 0.491707,
    classification: "success",
    quotaExceeded: false,
    finalText: result.final_text,
  });
  assert.equal(existsSync(pidFile), false);
});

test("uses the turn's cost when the session's is missing", async () => {
  const usage = { turn: { estimated_usd_micros: 2_000_000 } };
  const { agent, request } = setUp({ files: { "result.json": JSON.stringify({ usage }) } });
  const got = await agent.run(request);
  assert.deepEqual([got.costUsd, got.sessionId, got.finalText], [2, null, ""]);
});

test("returns nulls without a result file and drops an old one", async () => {
  const events = `${JSON.stringify({ data: { session_id: "sess_e" } })}\n{"data":`;
  const { agent, request, runDir } = setUp({ exit: 3, files: { "events.jsonl": events } });
  mkdirSync(runDir);
  writeFileSync(join(runDir, "result.json"), JSON.stringify(result));
  assert.deepEqual(await agent.run(request), {
    exitCode: 3,
    timedOut: false,
    resultFile: null,
    sessionId: "sess_e",
    costUsd: null,
    classification: null,
    quotaExceeded: false,
    finalText: "",
  });
});

test("returns nulls for a half-written result file", async () => {
  const { agent, request } = setUp({ exit: 1, files: { "result.json": '{"session_id":"se' } });
  const got = await agent.run(request);
  assert.deepEqual(
    [got.resultFile, got.sessionId, got.costUsd, got.classification],
    [null, null, null, null],
  );
});

for (const [label, todo] of [
  ["classification", { files: { "result.json": '{"exit_classification":"quota_exceeded"}' } }],
  ["final text", { files: { "result.json": '{"final_text":"Out of quota."}' } }],
  ["outcome", { files: { "result.json": '{"outcome":{"reason":"Usage limit"}}' } }],
  ["stderr", { stderr: `${"x".repeat(100_000)} Rate Limit hit` }],
  ["stderr log", { files: { "stderr.log": "quota exceeded" } }],
] as const) {
  test(`sees an exhausted quota in the ${label} of a failed run`, async () => {
    const { agent, request } = setUp({ ...todo, exit: 1 });
    assert.equal((await agent.run(request)).quotaExceeded, true);
  });
}

test("passes only a cleaned environment and the two arguments", async () => {
  const { agent, request, runDir } = setUp(
    {},
    {
      HOME: dir,
      TIRION_MODEL: "m1",
      FAKE_AGENT_EXTRA: "yes",
      GH_TOKEN: "secret",
      GITHUB_TOKEN: "secret",
      SONAR_TOKEN: "secret",
    },
  );
  await agent.run(request);
  const { args, env } = JSON.parse(readFileSync(join(runDir, "seen.json"), "utf8"));
  assert.deepEqual(args, [request.cwd, request.promptFile]);
  // macOS adds this one by itself.
  delete env.__CF_USER_TEXT_ENCODING;
  delete env.FAKE_AGENT_DO;
  // Node adds this one to every child when the tests run under coverage.
  delete env.NODE_V8_COVERAGE;
  assert.deepEqual(env, {
    PATH: process.env.PATH,
    HOME: dir,
    TIRION_MODEL: "m1",
    FAKE_AGENT_EXTRA: "yes",
    TIRION_TIMEOUT: "30",
    TIRION_MAX_REQUESTS: "7",
    TIRION_RUN_DIR: runDir,
    AGENT_MODE: "build",
  });
});

test("kills the whole group on the hard timeout", async () => {
  const { agent, request, runDir, pidFile } = setUp({ sleep: true, grandchild: true });
  const running = agent.run({ ...request, timeoutSec: 0 });
  await waitFor(() => existsSync(pidFile));
  const record = JSON.parse(readFileSync(pidFile, "utf8"));
  started.push(record.pid);
  const lstart = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(record.pid)], {
    env: { LC_ALL: "C", TZ: "UTC" },
    encoding: "utf8",
  });
  assert.equal(record.startedAt, lstart.trim());

  const got = await running;
  assert.deepEqual([got.timedOut, got.exitCode, got.resultFile], [true, null, null]);
  assert.equal(alive(grandchildOf(runDir)), false);
  assert.equal(existsSync(pidFile), false);
});

test("stops what a finished program left running", async () => {
  const { agent, request, runDir } = setUp({ grandchild: true });
  const got = await agent.run(request);
  assert.deepEqual([got.timedOut, got.exitCode], [false, 0]);
  assert.equal(alive(grandchildOf(runDir)), false);
});

test("rejects a command that cannot be started", async () => {
  const { request, stateDir } = setUp({});
  const agent = createAgent({ command: [join(dir, "missing")], stateDir });
  await assert.rejects(agent.run(request), /Cannot run the agent ".*missing"/);
});

test("kills the child when its pid cannot be recorded", async () => {
  const { agent, request, stateDir } = setUp({ sleep: true });
  mkdirSync(join(stateDir, "agent.pid.json"), { recursive: true });
  await assert.rejects(agent.run(request), /Cannot run the agent/);
});

test("reads AGENT_CMD as one path or a JSON array", () => {
  assert.deepEqual(parseAgentCommand("/a path/agent"), ["/a path/agent"]);
  assert.deepEqual(parseAgentCommand('["node","a b.js"]'), ["node", "a b.js"]);
  for (const value of [undefined, ""]) {
    assert.throws(() => parseAgentCommand(value), /AGENT_CMD is not set/);
  }
  for (const value of ["[", "[]", '[""]', "[1]"]) {
    assert.throws(() => parseAgentCommand(value), /JSON array of non-empty strings/);
  }
});

test("stops the agent a dead crew left running", async () => {
  const { agent, request, stateDir, pidFile } = setUp({ sleep: true });
  const running = agent.run(request);
  await waitFor(() => existsSync(pidFile));
  started.push(JSON.parse(readFileSync(pidFile, "utf8")).pid);
  assert.equal(await killOrphanAgent(stateDir, 300), true);
  assert.equal((await running).exitCode, null);
  assert.equal(existsSync(pidFile), false);
});

test("leaves a process with another start time alone", async (context) => {
  const child = sleeper();
  context.after(() => child.kill("SIGKILL"));
  const stateDir = join(dir, "reused");
  const path = writePidFile(stateDir, { pid: child.pid, startedAt: "wrong" });
  assert.equal(await killOrphanAgent(stateDir, 300), false);
  assert.equal(alive(child.pid as number), true);
  assert.equal(existsSync(path), false);
});

test("stops a group whose leader is gone", async () => {
  const file = join(dir, "left.pid");
  const code = `const child = require("node:child_process").spawn(process.execPath,
    ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    require("node:fs").writeFileSync(process.argv[1], String(child.pid));
    child.unref();`;
  const leader = spawn(process.execPath, ["-e", code, file], { detached: true, stdio: "ignore" });
  await once(leader, "exit");
  const left = Number(readFileSync(file, "utf8"));
  started.push(left);
  const stateDir = join(dir, "leaderless");
  writePidFile(stateDir, { pid: leader.pid, startedAt: "before" });
  assert.equal(await killOrphanAgent(stateDir, 300), true);
  await waitFor(() => !alive(left));
});

test("finds nothing without a usable pid file", async () => {
  const stateDir = join(dir, "none");
  assert.equal(await killOrphanAgent(stateDir), false);
  const gone = sleeper();
  const exited = once(gone, "exit");
  gone.kill("SIGKILL");
  await exited;
  for (const content of [
    "{",
    "null",
    { pid: 1, startedAt: "" },
    { pid: 0, startedAt: "" },
    { pid: gone.pid },
    { pid: gone.pid, startedAt: "" },
  ]) {
    const path = writePidFile(stateDir, content);
    assert.equal(await killOrphanAgent(stateDir), false);
    assert.equal(existsSync(path), false);
  }
});
