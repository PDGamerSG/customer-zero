// A browser-safe reader for night.jsonl that treats broken lines as readRunLog does.
import type { EventKind, LoggedEvent } from "../../../src/runlog.ts";
import { cleanDeep } from "./clean-text.ts";

/** Must list every kind of src/runlog.ts; the type below fails to compile when one is missing. */
const KNOWN: Record<EventKind, true> = {
  "run-start": true,
  "run-resume": true,
  "pair-rendered": true,
  "pair-clean": true,
  finding: true,
  verdict: true,
  "fix-start": true,
  "fix-result": true,
  "gate-result": true,
  "pr-opened": true,
  "pr-merged": true,
  parked: true,
  "step-start": true,
  "step-done": true,
  "case-checked": true,
  "step-skipped-already-done": true,
  "run-end": true,
  "agent-waiting": true,
  "agent-progress": true,
  "crew-error": true,
  "hostile-checked": true,
  "queue-empty": true,
  handoff: true,
};

/** How every line of a run log begins; a line cut by a kill is a broken piece of one. */
const LINE_START = '{"ts":"';

export type Stamp = { ts: string; runId: string; line: number };

export type ParsedLog = {
  /** Events of a known kind. */
  events: LoggedEvent[];
  /** Every event line, of any kind, for times and silences. */
  stamps: Stamp[];
  skippedLines: number[];
  unknownKinds: Record<string, number>;
};

type Raw = { ts: string; runId: string; seq: number; kind: string; data: object };

function isRaw(value: unknown): value is Raw {
  if (typeof value !== "object" || value === null) return false;
  const { ts, runId, seq, kind, data } = value as Record<string, unknown>;
  return (
    typeof ts === "string" &&
    typeof runId === "string" &&
    Number.isInteger(seq) &&
    typeof kind === "string" &&
    typeof data === "object" &&
    data !== null
  );
}

/** The event on a line, or null for a fragment left by a kill. Anything else is an error. */
function parseLine(text: string, line: number): Raw | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    if (text.startsWith(LINE_START) || LINE_START.startsWith(text)) return null;
    throw new Error(`Run log line ${line} is not an event`, { cause });
  }
  if (!isRaw(value)) throw new Error(`Run log line ${line} is not an event`);
  return value;
}

export function parseLog(content: string): ParsedLog {
  const log: ParsedLog = { events: [], stamps: [], skippedLines: [], unknownKinds: {} };
  const unknown = new Map<string, number>();
  for (const [index, text] of content.split("\n").entries()) {
    if (text === "") continue;
    const line = index + 1;
    const raw = parseLine(text, line);
    if (!raw) {
      log.skippedLines.push(line);
      continue;
    }
    log.stamps.push({ ts: raw.ts, runId: raw.runId, line });
    if (Object.hasOwn(KNOWN, raw.kind)) {
      log.events.push({ ...raw, data: cleanDeep(raw.data), line } as LoggedEvent);
    } else {
      unknown.set(raw.kind, (unknown.get(raw.kind) ?? 0) + 1);
    }
  }
  log.unknownKinds = Object.fromEntries(unknown);
  return log;
}
