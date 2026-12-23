import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { readRunLog, type LoggedEvent } from "../runlog.ts";

export type NightRun = { runId: string; startedAtMs: number; finished: boolean };
export type OpenStep = { itemId: string; stepId: string; epochId: string; sinceMs: number };
export type Journal = {
  has(kind: string): boolean;
  add(entry: { ts: string; kind: string }): void;
};

function textOf(path: string): string {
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

/** The driver's run.json, or null while there is none that can be used. */
export function readRun(path: string): NightRun | null {
  const run = parseObject(textOf(path));
  const runId = run?.["runId"];
  // The id names a folder, so it must not lead out of the runs folder.
  if (typeof runId !== "string" || basename(runId) !== runId || ["", ".", ".."].includes(runId)) return null;
  const startedAtMs = new Date(run?.["startedAt"] as string | number).getTime();
  if (Number.isNaN(startedAtMs)) return null;
  return { runId, startedAtMs, finished: Boolean(run?.["finished"]) };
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

/** The steps that are running. An item does one at a time, so a later start or parking ends the earlier one. */
export function openSteps(events: LoggedEvent[]): OpenStep[] {
  const open = new Map<string, OpenStep>();
  for (const event of events) {
    const data = event.data as Record<string, unknown>;
    const itemId = String(data["itemId"]);
    const stepId = String(data["stepId"]);
    const epochId = String(data["epochId"]);
    const running = open.get(itemId);
    if (event.kind === "step-start") {
      open.set(itemId, { itemId, stepId, epochId, sinceMs: Date.parse(event.ts) });
      continue;
    }
    const done = event.kind === "step-done" && running?.stepId === stepId && running.epochId === epochId;
    if (done || event.kind === "parked") open.delete(itemId);
  }
  return [...open.values()];
}

/** A JSON-lines file that survives a restart of its writer. */
export function openJournal(path: string): Journal {
  return {
    has(kind) {
      return textOf(path).split("\n").some((line) => parseObject(line)?.["kind"] === kind);
    },
    add(entry) {
      mkdirSync(dirname(path), { recursive: true });
      const content = textOf(path);
      // A line cut by a kill must not swallow the next one.
      const lead = content === "" || content.endsWith("\n") ? "" : "\n";
      appendFileSync(path, `${lead}${JSON.stringify(entry)}\n`);
    },
  };
}
