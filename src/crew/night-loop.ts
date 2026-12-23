import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Agent } from "../tools/agent.ts";
import { dropPassRecord } from "./pass-record.ts";
import { hasWaiting, logError, runPass, workOn, type DryRow, type Night } from "./pass.ts";
import { writeJson } from "./queue.ts";

const SLICE_MS = 5000;
const RUN_ID = /^(?:night|dry)-\d{8}-\d{6}$/;
/** After SIGTERM or SIGINT, and when another driver holds the lock: the next start goes on. */
export const STOPPED_EXIT = 75;

export type RunStatus = "running" | "stopped" | "finished";

export type RunState = {
  runId: string;
  /** The driver working on the run, or the last one that did. */
  pid: number;
  startedAt: string;
  deadline: string;
  status: RunStatus;
};

export type OpenRun = {
  state: RunState;
  resumed: boolean;
  finish(): void;
  /** Records a stop by signal. A finished run stays finished. */
  halt(): void;
};

export type EndReason = "deadline" | "once" | "dry-run" | "stopped";

function readState(path: string): RunState | null {
  if (!existsSync(path)) return null;
  const state = JSON.parse(readFileSync(path, "utf8")) as RunState;
  // The id names a folder.
  if (!RUN_ID.test(state.runId)) throw new Error(`Run file ${path} holds a bad run id`);
  return state;
}

function freshState(now: Date, hours: number, prefix: string): RunState {
  const stamp = now.toISOString().replaceAll("-", "").replaceAll(":", "").slice(0, 15);
  return {
    runId: `${prefix}-${stamp.replace("T", "-")}`,
    pid: process.pid,
    startedAt: now.toISOString(),
    deadline: new Date(now.getTime() + hours * 3_600_000).toISOString(),
    status: "running",
  };
}

/** Goes on with an unfinished run, else starts one. A dry run never goes on. */
export function openRun(input: { stateDir: string; hours: number; dryRun: boolean; now: Date }): OpenRun {
  const { stateDir, hours, dryRun, now } = input;
  const path = join(stateDir, dryRun ? "dry-run.json" : "run.json");
  const found = dryRun ? null : readState(path);
  const resumed = found !== null && found.status !== "finished";
  const state: RunState = resumed
    ? { ...found, pid: process.pid, status: "running" }
    : freshState(now, hours, dryRun ? "dry" : "night");
  if (!resumed) dropPassRecord(stateDir);
  writeJson(path, state);
  let status = state.status;
  const mark = (next: RunStatus): void => {
    status = next;
    writeJson(path, { ...state, status });
  };
  return {
    state,
    resumed,
    finish() {
      mark("finished");
      dropPassRecord(stateDir);
    },
    halt() {
      if (status !== "finished") mark("stopped");
    },
  };
}

async function waitUntil({ deps, deadline, stopped }: Night, until: number): Promise<void> {
  const end = Math.min(until, deadline);
  for (let left = end - deps.now().getTime(); left > 0 && !stopped(); left = end - deps.now().getTime()) {
    await deps.sleep(Math.min(SLICE_MS, left));
  }
}

/** A pass that fails as a whole has decided nothing. */
async function safePass(night: Night): Promise<{ decided: number; rows: DryRow[] }> {
  try {
    return await runPass(night);
  } catch (error) {
    logError(night.deps.log, "pass", error);
    return { decided: 0, rows: [] };
  }
}

export type Plan = { once: boolean; passMs: number; resumed: boolean };

export async function runNight(
  night: Night,
  { once, passMs, resumed }: Plan,
): Promise<{ reason: EndReason; rows: DryRow[] }> {
  const { deps, deadline, stopped, dryRun } = night;
  const unfinished = resumed ? night.queue.current() : null;
  if (unfinished) await workOn(night, unfinished);
  // Cut after its one pass, before the report was out.
  if (night.record?.read().done) return { reason: "once", rows: [] };
  while (!stopped() && deps.now().getTime() < deadline) {
    const began = deps.now().getTime();
    const { decided, rows } = await safePass(night);
    if (stopped()) break;
    if (dryRun) return { reason: "dry-run", rows };
    if (once) {
      night.record?.end();
      return { reason: "once", rows };
    }
    // Work is left and the pass got somewhere, so there is no reason to wait.
    if (decided === 0 || !hasWaiting(night)) await waitUntil(night, began + passMs);
  }
  return { reason: stopped() ? "stopped" : "deadline", rows: [] };
}

export type Stop = {
  stopped(): boolean;
  signal(): void;
  /** Called during the first signal, or at once when it has already come. */
  onSignal(listener: () => void): void;
};

/** The first signal stops the agent and then exits, the second exits at once. */
export function createStop(input: { kill: () => Promise<unknown>; exit: (code: number) => void }): Stop {
  let asked = false;
  let notify: (() => void) | undefined;
  return {
    stopped: () => asked,
    onSignal(listener) {
      notify = listener;
      if (asked) listener();
    },
    signal() {
      if (asked) {
        input.exit(STOPPED_EXIT);
        return;
      }
      asked = true;
      notify?.();
      void input
        .kill()
        .catch((error: unknown) => console.error(String(error)))
        .finally(() => input.exit(STOPPED_EXIT));
    },
  };
}

/**
 * After a stop signal no run returns: the crew must not judge the work of an agent it killed
 * itself. The process exits while this waits.
 */
export function haltingAgent(agent: Agent, stopped: () => boolean): Agent {
  const halt = async () => {
    if (!stopped()) return;
    await new Promise<never>(() => {
      // Never settles.
    });
  };
  return {
    async run(request) {
      await halt();
      try {
        return await agent.run(request);
      } finally {
        await halt();
      }
    },
  };
}
