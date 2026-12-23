import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { readRunLog, type LoggedEvent } from "../runlog.ts";

export type NightRun = { runId: string; startedAtMs: number };
export type RunningStep = { itemId: string; stepId: string; epochId: string; sinceMs: number };
export type Journal = {
  has(kind: string): boolean;
  add(entry: { ts: string; kind: string }): void;
};

/** After one of these no step is running, whether or not it was done. */
const CUT_OFF_KINDS = ["parked", "crew-error", "run-end", "run-resume"];

/** The content of a file, or "" while there is none. */
export function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    // Half-written by a kill, or not there at all.
    return null;
  }
}

/** The run named by the driver's run.json, or null while there is none that can be used. */
export function readRun(path: string): NightRun | null {
  const run = parseObject(readText(path));
  const runId = run?.["runId"];
  // The id names a folder, so it must not lead out of the runs folder.
  if (typeof runId !== "string" || basename(runId) !== runId || ["", ".", ".."].includes(runId)) return null;
  const startedAtMs = new Date(run?.["startedAt"] as string | number).getTime();
  if (Number.isNaN(startedAtMs)) return null;
  return { runId, startedAtMs };
}

/** The events of the night log; none while the driver has not written it yet. */
export function readNightEvents(path: string): LoggedEvent[] {
  try {
    return readRunLog(path).events;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** The crew does one step at a time, so only the newest start can still be running. */
export function runningStep(events: LoggedEvent[]): RunningStep | null {
  let running: RunningStep | null = null;
  for (const event of events) {
    // As a plain string: the driver may log kinds that are not in the list here.
    const kind: string = event.kind;
    const data = event.data as Record<string, unknown>;
    const itemId = String(data["itemId"]);
    const stepId = String(data["stepId"]);
    const epochId = String(data["epochId"]);
    if (kind === "step-start") {
      running = { itemId, stepId, epochId, sinceMs: Date.parse(event.ts) };
      continue;
    }
    const done =
      kind === "step-done" && running?.itemId === itemId && running.stepId === stepId && running.epochId === epochId;
    if (done || CUT_OFF_KINDS.includes(kind)) running = null;
  }
  return running;
}

/** A JSON-lines file that survives a restart of its writer. */
export function openJournal(path: string): Journal {
  return {
    has(kind) {
      return readText(path).split("\n").some((line) => parseObject(line)?.["kind"] === kind);
    },
    add(entry) {
      mkdirSync(dirname(path), { recursive: true });
      const content = readText(path);
      // A line cut by a kill must not swallow the next one.
      const lead = content === "" || content.endsWith("\n") ? "" : "\n";
      appendFileSync(path, `${lead}${JSON.stringify(entry)}\n`);
    },
  };
}
