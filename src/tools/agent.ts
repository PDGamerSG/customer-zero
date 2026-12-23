import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export type AgentMode = "read-only" | "build";
export type AgentRequest = {
  cwd: string;
  promptFile: string;
  mode: AgentMode;
  timeoutSec: number;
  maxRequests: number;
  /** Folder for this run's output, passed on as TIRION_RUN_DIR. */
  runDir: string;
};
export type AgentResult = {
  /** Null when it was killed by a signal. */
  exitCode: number | null;
  timedOut: boolean;
  /** Null when no readable result file exists. */
  resultFile: string | null;
  sessionId: string | null;
  /** Null means unknown, which is not zero. */
  costUsd: number | null;
  classification: string | null;
  quotaExceeded: boolean;
  /** Empty when unknown. */
  finalText: string;
};
export type Agent = { run(request: AgentRequest): Promise<AgentResult> };
export type AgentOptions = {
  command: string[];
  stateDir: string;
  env?: NodeJS.ProcessEnv;
  killGraceMs?: number;
  /** How long past timeoutSec the program may take to stop by itself. */
  hardTimeoutExtraMs?: number;
};

const KILL_GRACE_MS = 15_000;
const HARD_TIMEOUT_EXTRA_MS = 90_000;
const POLL_MS = 50;
/** How long to wait for a killed group to disappear, and for its pipes to close. */
const SETTLE_MS = 2000;
const TAIL_BYTES = 64 * 1024;
const HEAD_BYTES = 1024 * 1024;
const PASSED_ON = ["HOME", "USER", "PATH", "LANG", "TMPDIR", "TIRION_MODEL"];
const QUOTA_PHRASES = /out of quota|quota exceeded|usage limit|rate limit/i;

export function parseAgentCommand(value: string | undefined): string[] {
  if (!value) throw new Error("AGENT_CMD is not set");
  if (!value.startsWith("[")) return [value];
  const problem = "AGENT_CMD must be a JSON array of non-empty strings";
  let parts: unknown;
  try {
    parts = JSON.parse(value);
  } catch (cause) {
    throw new Error(problem, { cause });
  }
  const isPart = (part: unknown) => typeof part === "string" && part !== "";
  if (!Array.isArray(parts) || parts.length === 0 || !parts.every(isPart)) {
    throw new Error(problem);
  }
  return parts;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    return asObject(JSON.parse(text));
  } catch {
    // Half-written by a kill, or not there at all.
    return null;
  }
}

/** Up to `bytes` from one end of a file, or "" when it cannot be read. */
function readEnd(path: string, bytes: number, end: "head" | "tail"): string {
  let file: number | undefined;
  try {
    file = openSync(path, "r");
    const { size } = fstatSync(file);
    const buffer = Buffer.alloc(Math.min(size, bytes));
    const position = end === "head" ? 0 : size - buffer.length;
    const length = readSync(file, buffer, 0, buffer.length, position);
    return buffer.toString("utf8", 0, length);
  } catch {
    return "";
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

/** False only when no process of the group is left. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function groupEnds(pid: number, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (signalGroup(pid, 0)) {
    if (Date.now() >= deadline) return false;
    await sleep(POLL_MS);
  }
  return true;
}

/** SIGTERM first, so the program can clean up its own children. */
async function stopGroup(pid: number, graceMs: number): Promise<void> {
  if (!signalGroup(pid, "SIGTERM")) return;
  if (await groupEnds(pid, graceMs)) return;
  signalGroup(pid, "SIGKILL");
  await groupEnds(pid, SETTLE_MS);
}

/** When the process started, or null when there is no such process. */
function startTime(pid: number): string | null {
  try {
    // A fixed locale and time zone, so a restarted crew reads the same text.
    const output = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
      env: { LC_ALL: "C", TZ: "UTC" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.trim() || null;
  } catch (error) {
    // ps exits with 1 when nothing matches. Anything else means it did not work.
    if ((error as { status?: number }).status === 1) return null;
    throw error;
  }
}

function pidPath(stateDir: string): string {
  return join(stateDir, "agent.pid.json");
}

function recordPid(stateDir: string, pid: number): void {
  const path = pidPath(stateDir);
  const temp = `${path}.tmp`;
  writeFileSync(temp, JSON.stringify({ pid, startedAt: startTime(pid) ?? "" }));
  renameSync(temp, path);
}

async function stopRecorded(path: string, graceMs: number): Promise<boolean> {
  const record = parseObject(readEnd(path, TAIL_BYTES, "head"));
  const pid = record?.pid;
  const startedAt = record?.startedAt;
  // A group id of 0 or 1 would signal far more than one agent.
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 1) return false;
  if (typeof startedAt !== "string") return false;
  const current = startTime(pid);
  // Another process has the pid now, so neither it nor its group is ours.
  if (current !== null && current !== startedAt) return false;
  if (!signalGroup(pid, 0)) return false;
  await stopGroup(pid, graceMs);
  return true;
}

/** True when an agent left by a dead crew was found and stopped. */
export async function killOrphanAgent(
  stateDir: string,
  killGraceMs = KILL_GRACE_MS,
): Promise<boolean> {
  const path = pidPath(stateDir);
  const stopped = await stopRecorded(path, killGraceMs);
  rmSync(path, { force: true });
  return stopped;
}

/** The whole environment of the agent: no token of the crew may be in it. */
function childEnv(env: NodeJS.ProcessEnv, request: AgentRequest): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(
    ([name, value]) => value && (PASSED_ON.includes(name) || name.startsWith("FAKE_AGENT_")),
  );
  return {
    ...Object.fromEntries(kept),
    TIRION_TIMEOUT: String(request.timeoutSec),
    TIRION_MAX_REQUESTS: String(request.maxRequests),
    TIRION_RUN_DIR: request.runDir,
    AGENT_MODE: request.mode,
  };
}

/** Keeps the last TAIL_BYTES of a stream and returns a reader for them. */
function keepTail(stream: NodeJS.ReadableStream): () => string {
  let tail = Buffer.alloc(0);
  stream.on("data", (chunk: Buffer) => {
    tail = Buffer.concat([tail, chunk]).subarray(-TAIL_BYTES);
  });
  return () => tail.toString("utf8");
}

type Ending = { exitCode: number | null; timedOut: boolean; stderrTail: string };

/** Waits for the program and leaves no process of its group behind. */
async function supervise(
  child: ChildProcess,
  stateDir: string,
  limits: { timeoutMs: number; graceMs: number },
): Promise<Ending> {
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("exit", resolve);
    child.once("error", reject);
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  // Nothing reads stdout, but it must be drained or the program blocks.
  child.stdout?.resume();
  const stderrTail = keepTail(child.stderr as NodeJS.ReadableStream);
  const { pid } = child;
  // No pid means it never started, and `exited` rejects with the reason.
  if (pid === undefined) await exited;
  const group = pid as number;
  try {
    recordPid(stateDir, group);
  } catch (error) {
    signalGroup(group, "SIGKILL");
    throw error;
  }

  let stopping: Promise<void> | undefined;
  const timer = setTimeout(() => {
    stopping = stopGroup(group, limits.graceMs);
  }, limits.timeoutMs);
  const exitCode = await exited;
  clearTimeout(timer);
  const timedOut = stopping !== undefined;
  // After a normal exit too: a process left behind could still change the files.
  await (stopping ?? stopGroup(group, limits.graceMs));
  // A process that left the group can hold the pipes open for ever.
  await Promise.race([closed, sleep(SETTLE_MS, undefined, { ref: false })]);
  child.stdout?.destroy();
  child.stderr?.destroy();
  rmSync(pidPath(stateDir), { force: true });
  return { exitCode, timedOut, stderrTail: stderrTail() };
}

function costOf(result: Record<string, unknown> | null): number | null {
  const usage = asObject(result?.usage);
  for (const part of [usage?.session, usage?.turn]) {
    const micros = asObject(part)?.estimated_usd_micros;
    if (typeof micros === "number") return micros / 1e6;
  }
  return null;
}

/** The session id from the first event, for a run that left no result file. */
function sessionFromEvents(runDir: string): string | null {
  const head = readEnd(join(runDir, "events.jsonl"), HEAD_BYTES, "head");
  const event = parseObject(head.split("\n", 1)[0] ?? "");
  return asString(asObject(event?.data)?.session_id);
}

function readResult(runDir: string, ending: Ending): AgentResult {
  const path = join(runDir, "result.json");
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    // The program was stopped before it wrote one.
  }
  const result = parseObject(text);
  const classification = asString(result?.exit_classification);
  const finalText = asString(result?.final_text) ?? "";
  const clues = [
    // Classifications are written like_this.
    classification?.replaceAll("_", " "),
    finalText,
    JSON.stringify(result?.outcome),
    ending.stderrTail,
    readEnd(join(runDir, "stderr.log"), TAIL_BYTES, "tail"),
  ];
  return {
    exitCode: ending.exitCode,
    timedOut: ending.timedOut,
    resultFile: result ? path : null,
    sessionId: result ? asString(result.session_id) : sessionFromEvents(runDir),
    costUsd: costOf(result),
    classification,
    quotaExceeded: ending.exitCode !== 0 && clues.some((clue) => QUOTA_PHRASES.test(clue ?? "")),
    finalText,
  };
}

export function createAgent(options: AgentOptions): Agent {
  const {
    command,
    stateDir,
    env = process.env,
    killGraceMs = KILL_GRACE_MS,
    hardTimeoutExtraMs = HARD_TIMEOUT_EXTRA_MS,
  } = options;
  const [program = "", ...args] = command;

  return {
    async run(request) {
      mkdirSync(stateDir, { recursive: true });
      mkdirSync(request.runDir, { recursive: true });
      rmSync(join(request.runDir, "result.json"), { force: true });
      let ending: Ending;
      try {
        const child = spawn(program, [...args, request.cwd, request.promptFile], {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: childEnv(env, request),
        });
        const timeoutMs = request.timeoutSec * 1000 + hardTimeoutExtraMs;
        ending = await supervise(child, stateDir, { timeoutMs, graceMs: killGraceMs });
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`Cannot run the agent "${program}": ${reason}`, { cause });
      }
      return readResult(request.runDir, ending);
    },
  };
}
