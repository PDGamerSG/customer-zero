import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { slotDir } from "../src/crew/item.ts";
import { openLedger } from "../src/ledger.ts";
import { readRunLog } from "../src/runlog.ts";
import { createFakeCrew, FIXED_FILE, item } from "./fakes/fake-crew.ts";
import type { ChildConfig } from "./fixtures/crew-child.ts";

const WAIT_MS = 60_000;
const POLL_MS = 50;
const projectDir = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "kill-"));

const children: ChildProcess[] = [];
/** Process groups of the agents, which are not children of this process. */
const agents: number[] = [];
after(() => {
  for (const child of children) child.kill("SIGKILL");
  for (const pid of agents) {
    if (alive(-pid)) process.kill(-pid, "SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
});

// Without the machine's git settings, here and in the crew.
const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  FAKE_AGENT_SLOW_FLAG: join(root, "slow"),
};

function git(cwd: string, ...args: string[]): string {
  const author = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
  return execFileSync("git", [...author, ...args], { cwd, env, encoding: "utf8", stdio: "pipe" });
}

/** A bare remote and the crew's clone of it, holding the broken template. */
function createRepositories() {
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

function createConfig(): ChildConfig {
  const { deps } = createFakeCrew();
  const testFileCommand =
    `test -f packages/email/tests/{file} && grep -q finished ${FIXED_FILE}` +
    ` || { echo "customer-zero: greeting has a name"; exit 1; }`;
  return {
    ...createRepositories(),
    stateDir: join(root, "state"),
    logDir: join(root, "log"),
    runId: "kill-run",
    ledgerPath: join(root, "ledger.sqlite"),
    target: {
      ...deps.target,
      slotsDir: join(root, "slots"),
      nodeBinary: process.execPath,
      testFileCommand,
      testCommand: "true",
    },
    limits: deps.limits,
    customers: deps.customers,
    item,
  };
}

function startCrew(configPath: string) {
  const child = spawn(process.execPath, ["test/fixtures/crew-child.ts", configPath], {
    cwd: projectDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk: Buffer) => (output.stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output.stderr += chunk.toString()));
  return { child, output, closed: once(child, "close", { signal: AbortSignal.timeout(WAIT_MS) }) };
}

/** A process, or with a negative id a process group. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(done: () => boolean, problem: () => string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!done()) {
    assert.ok(Date.now() < deadline, problem());
    await sleep(POLL_MS);
  }
}

function textOf(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

test("a crew killed in the middle of a fix goes on where it was", { timeout: 4 * WAIT_MS }, async () => {
  const config = createConfig();
  const configPath = join(root, "config.json");
  writeFileSync(configPath, JSON.stringify(config));
  const flag = env["FAKE_AGENT_SLOW_FLAG"] as string;
  writeFileSync(flag, "");
  const edited = join(slotDir(config.target, item.id), FIXED_FILE);
  const pidFile = join(config.stateDir, "agent.pid.json");

  const first = startCrew(configPath);
  await waitFor(
    () => {
      assert.equal(first.child.exitCode, null, first.output.stderr);
      return textOf(edited) === "half edit\n" && existsSync(pidFile);
    },
    () => `no half edit: ${first.output.stderr}`,
  );
  const orphan = (JSON.parse(readFileSync(pidFile, "utf8")) as { pid: number }).pid;
  agents.push(orphan);
  first.child.kill("SIGKILL");
  await first.closed;
  assert.ok(alive(orphan), "the agent outlives its crew");
  rmSync(flag);

  const second = startCrew(configPath);
  const [code] = await second.closed;
  assert.equal(code, 0, second.output.stderr);
  assert.equal((JSON.parse(second.output.stdout) as { status: string }).status, "fixed");
  await waitFor(
    () => !alive(orphan),
    () => "the orphaned agent is still running",
  );

  const { events } = readRunLog(join(config.logDir, `${config.runId}.jsonl`));
  const dataOf = (kind: string) =>
    events.filter((event) => event.kind === kind).map((event) => event.data as Record<string, unknown>);
  const starts = (stepId: string) => dataOf("step-start").filter((data) => data["stepId"] === stepId);
  assert.equal(starts("judge").length, 1);
  assert.equal(starts("prove").length, 1);
  assert.deepEqual(
    starts("fix").map((data) => data["resumed"]),
    [false, true],
  );
  assert.deepEqual(
    dataOf("step-skipped-already-done").map((data) => data["stepId"]),
    ["judge", "prove"],
  );
  for (const kind of ["run-start", "run-resume", "verdict", "pr-merged"]) {
    assert.equal(dataOf(kind).length, 1, kind);
  }
  assert.equal(git(config.remotePath, "show", `customer-zero/${item.id}:${FIXED_FILE}`), "finished edit\n");
  const ledger = openLedger(config.ledgerPath);
  const counts = ledger.counts("2000-01-01");
  ledger.close();
  assert.deepEqual(counts, { clean: 0, fixed: item.customers.length, parked: 0, rejected: 0 });
});
