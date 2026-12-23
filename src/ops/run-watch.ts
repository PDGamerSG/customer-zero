import { join } from "node:path";
import {
  openJournal,
  readNightEvents,
  readRun,
  readText,
  runningStep,
  type Journal,
  type NightRun,
  type RunningStep,
} from "./run-files.ts";

export type Paths = { stateDir: string; runsDir: string };
export type WatchDeps = { now(): number; say(message: string): void };
/** Written once into the journal of every run. */
export type Opening = { kind: string; fields: object };
export type RunWatch = {
  /** To be called just before a driver is started. */
  beforeDriver(): void;
  /** Takes the run of the driver, once it shows. */
  look(): void;
  /** Writes a line, or keeps it back while no run is taken. */
  record(kind: string, fields: object): void;
  has(kind: string): boolean;
  /** When the taken run started, or null while none is taken. */
  startedAtMs(): number | null;
  /** The step of the taken run that the current driver is doing. */
  runningStep(): RunningStep | null;
};

/** How the night log looked before the current driver was started. */
type Mark = { runId: string | null; length: number; lines: number };

/** Follows which run the driver is working on, and keeps the journal of that run. */
export function createRunWatch(paths: Paths, opening: Opening, deps: WatchDeps): RunWatch {
  const runFile = join(paths.stateDir, "run.json");
  const nightLog = (runId: string) => join(paths.runsDir, runId, "night.jsonl");
  let taken: (NightRun & { journal: Journal }) | null = null;
  let mark: Mark = { runId: null, length: 0, lines: 0 };
  let complained = false;
  const waiting: { ts: string; kind: string }[] = [];

  /** A log that cannot be read must not leave the night without a supervisor. */
  function readOr<T>(read: () => T, otherwise: T): T {
    try {
      return read();
    } catch (error) {
      if (!complained) deps.say(`cannot look for the planned kill: ${String(error)}`);
      complained = true;
      return otherwise;
    }
  }

  const logText = (runId: string) => readOr(() => readText(nightLog(runId)), "");

  function record(kind: string, fields: object): void {
    const entry = { ts: new Date(deps.now()).toISOString(), kind, ...fields };
    if (taken) taken.journal.add(entry);
    else waiting.push(entry);
  }

  function take(run: NightRun): void {
    const journal = openJournal(join(paths.runsDir, run.runId, "supervisor.jsonl"));
    taken = { ...run, journal };
    for (const line of waiting.splice(0)) journal.add(line);
    if (!journal.has(opening.kind)) record(opening.kind, opening.fields);
  }

  return {
    beforeDriver() {
      const runId = readRun(runFile)?.runId ?? taken?.runId ?? null;
      const text = runId === null ? "" : logText(runId);
      const lines = text.split("\n").length - (text === "" || text.endsWith("\n") ? 1 : 0);
      mark = { runId, length: text.length, lines };
    },
    look() {
      const run = readRun(runFile);
      if (!run || run.runId === taken?.runId) return;
      // The run that was there before may be of a night that is over.
      if (run.runId === mark.runId && logText(run.runId).length <= mark.length) return;
      take(run);
    },
    record,
    has: (kind) => taken?.journal.has(kind) ?? false,
    startedAtMs: () => taken?.startedAtMs ?? null,
    runningStep() {
      if (!taken) return null;
      const { runId } = taken;
      const after = mark.runId === runId ? mark.lines : 0;
      const events = readOr(() => readNightEvents(nightLog(runId)), []);
      return runningStep(events.filter((event) => event.line > after));
    },
  };
}
