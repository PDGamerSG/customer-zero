import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const EVENT_KINDS = [
  "run-start",
  "run-resume",
  "pair-rendered",
  "pair-clean",
  "finding",
  "verdict",
  "fix-start",
  "fix-result",
  "gate-result",
  "pr-opened",
  "pr-merged",
  "parked",
  "step-start",
  "step-done",
  "case-checked",
  "step-skipped-already-done",
  "run-end",
  "agent-waiting",
  "agent-progress",
  "crew-error",
  "hostile-checked",
  "queue-empty",
  "handoff",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export type PairData = {
  templateId: string;
  customerId: string;
  /** Tells apart two work items that share a template and a customer. */
  itemId?: string;
};
export type FindingData = PairData & { rule: string; field?: string | null; where?: string };
/** One part of the crew passes an item to another. */
export type HandoffData = PairData & {
  from: string;
  to: string;
  reason: string;
  /** The Omega trace of the model turn that handed over, when one did. */
  traceId?: string;
};
export type VerdictData = PairData & {
  verdict: string;
  file: string;
  line: number;
  reason: string;
  /** Left out when the cost is not known. */
  cost_usd?: number;
  sessionId: string | null;
};
export type FixResultData = PairData & {
  ok: boolean;
  /** Left out when the cost is not known, which is not the same as zero. */
  cost_usd?: number;
  before?: string;
  after?: string;
  error?: string;
};
export type GateResultData = PairData & {
  passed: boolean;
  commitSha: string;
  detail?: string;
  /** The gate was not asked: not passed, but not a rejection either. */
  skipped?: boolean;
};
export type CaseCheckedData = {
  caseId: string;
  pairs: number;
  settled: number;
  findings: number;
};
export type PrData = PairData & { prUrl: string };
export type ParkedData = PairData & { reason: string };
export type AgentWaitingData = { reason: string; minutes: number };
export type CrewErrorData = { where: string; message: string };
/** Counts only: nothing about a hostile customer goes into the log. */
export type HostileCheckedData =
  | { passed: number; blockedAtInput: number; heldCauses: number }
  /** Logs written before causes were counted. */
  | { passed: number; heldForReview: number };
/** Counts of (case, customer) pairs. */
export type QueueEmptyData = { rendered: number; open: number; settled: number };
type OpenData = Record<string, unknown>;

export type EventDataMap = {
  "run-start": OpenData;
  "run-resume": OpenData;
  "pair-rendered": PairData;
  "pair-clean": PairData;
  finding: FindingData;
  verdict: VerdictData;
  "fix-start": PairData;
  "fix-result": FixResultData;
  "gate-result": GateResultData;
  "pr-opened": PrData;
  "pr-merged": PrData;
  parked: ParkedData;
  "step-start": OpenData;
  "step-done": OpenData;
  "case-checked": CaseCheckedData;
  "step-skipped-already-done": OpenData;
  "run-end": OpenData;
  "agent-waiting": AgentWaitingData;
  "agent-progress": { seconds: number };
  "crew-error": CrewErrorData;
  "hostile-checked": HostileCheckedData;
  "queue-empty": QueueEmptyData;
  handoff: HandoffData;
};

/** One event as written, discriminated by kind. */
export type RunEvent = {
  [K in EventKind]: { ts: string; runId: string; seq: number; kind: K; data: EventDataMap[K] };
}[EventKind];

/** One event as read back, with its real line number in the file. */
export type LoggedEvent = {
  [K in EventKind]: Extract<RunEvent, { kind: K }> & { line: number };
}[EventKind];

export type RunLogContents = { events: LoggedEvent[]; skippedLines: number[] };

export type RunLog = {
  path: string;
  event<K extends EventKind>(kind: K, data: EventDataMap[K]): void;
};

/** How every line written here begins; a line cut by a kill is a broken piece of one. */
const LINE_START = '{"ts":"';

function isEvent(value: unknown): value is RunEvent {
  if (typeof value !== "object" || value === null) return false;
  const { ts, runId, seq, kind, data } = value as Record<string, unknown>;
  return (
    typeof ts === "string" &&
    typeof runId === "string" &&
    Number.isInteger(seq) &&
    EVENT_KINDS.some((known) => known === kind) &&
    typeof data === "object" &&
    data !== null
  );
}

/** The event on a line, or null for a fragment left by a kill. Anything else is an error. */
function parseLine(text: string, line: number): LoggedEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    if (text.startsWith(LINE_START) || LINE_START.startsWith(text)) return null;
    throw new Error(`Run log line ${line} is not an event`, { cause });
  }
  if (!isEvent(value)) throw new Error(`Run log line ${line} is not an event`);
  return { ...value, line };
}

function parseLog(content: string): RunLogContents {
  const contents: RunLogContents = { events: [], skippedLines: [] };
  for (const [index, text] of content.split("\n").entries()) {
    if (text === "") continue;
    const event = parseLine(text, index + 1);
    if (event) contents.events.push(event);
    else contents.skippedLines.push(index + 1);
  }
  return contents;
}

export function readRunLog(path: string): RunLogContents {
  return parseLog(readFileSync(path, "utf8"));
}

export function createRunLog(dir: string, runId: string, fileName = `${runId}.jsonl`): RunLog {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, fileName);
  const content = existsSync(path) ? readFileSync(path, "utf8") : "";
  let seq = parseLog(content).events.at(-1)?.seq ?? 0;
  // A cut last line must not swallow the next event.
  let lead = content === "" || content.endsWith("\n") ? "" : "\n";

  return {
    path,
    event(kind, data) {
      seq += 1;
      const line = JSON.stringify({ ts: new Date().toISOString(), runId, seq, kind, data });
      appendFileSync(path, `${lead}${line}\n`);
      lead = "";
    },
  };
}
