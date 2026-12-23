// The time axis. Long stretches with no work on any item are squeezed into narrow bands.
import { formatClock } from "../lib/format.ts";
import type { LoggedEvent } from "../../../src/runlog.ts";
import { shortLength } from "./words.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** India is five and a half hours ahead of UTC, all year. */
const IST_OFFSET = 5.5 * HOUR;
const IDLE_MS = 10 * MINUTE;
/** Widths in percent of the line. All bands together leave at least 70 to the work. */
const BAND_WIDTH = 7;
const MAX_BANDS_WIDTH = 30;
const HOUR_SPACING = 13;
/** How much of the line one letter of a band's name takes, on a narrow line. */
const LETTER_WIDTH = 1.8;

export type Stretch = { from: number; to: number; nothingLeft: boolean };

export type Scale = (ts: string) => number;

export type Band = {
  x: number;
  width: number;
  ts: string;
  label: string;
  /** What is written under the band: the label, its length alone, or nothing without room. */
  text: string;
  row: 0 | 1 | null;
  left: number;
};

/** Looking and reporting, which go on while there is nothing to do. */
const IDLE_KINDS: ReadonlySet<string> = new Set([
  "pair-rendered",
  "pair-clean",
  "finding",
  "case-checked",
  "queue-empty",
  "agent-progress",
  "hostile-checked",
  "step-skipped-already-done",
]);

const STEP_OVER: ReadonlySet<string> = new Set([
  "step-done",
  "parked",
  "run-resume",
  "run-end",
  "agent-waiting",
]);

/** The times at which the queue was found empty with nothing open. */
function emptied(events: LoggedEvent[]): number[] {
  return events
    .filter(({ kind, data }) => kind === "queue-empty" && (data as { open?: unknown }).open === 0)
    .map(({ ts }) => Date.parse(ts));
}

/** More than ten minutes with no work. The time inside a running step is work. */
export function idleStretches(events: LoggedEvent[], from: number, to: number): Stretch[] {
  const empty = emptied(events);
  const found: Stretch[] = [];
  let last = from;
  let inStep = false;
  const close = (at: number, working: boolean) => {
    if (working || !(at - last > IDLE_MS)) return;
    const nothingLeft = empty.some((time) => time >= last && time < at);
    found.push({ from: last, to: at, nothingLeft });
  };
  for (const { kind, ts } of events) {
    const at = Date.parse(ts);
    if (IDLE_KINDS.has(kind) || !(at >= last)) continue;
    close(at, inStep && kind !== "run-resume");
    last = at;
    inStep = kind === "step-start" || (inStep && !STEP_OVER.has(kind));
  }
  close(to, inStep);
  return found;
}

/** Positions in percent. Held inside the line, so a clock set back cannot draw outside it. */
export function scaleOf(from: number, to: number, idle: Stretch[] = []): Scale {
  const worked = to - from - idle.reduce((total, gap) => total + gap.to - gap.from, 0);
  const squeezed = worked > 0 ? Math.min(MAX_BANDS_WIDTH, idle.length * BAND_WIDTH) : 100;
  const bands = idle.length === 0 ? 0 : squeezed;
  const perMs = worked > 0 ? (100 - bands) / worked : 0;
  const position = (at: number): number => {
    let x = 0;
    let cursor = from;
    for (const gap of idle) {
      if (at <= gap.from) break;
      x += (gap.from - cursor) * perMs;
      const inside = Math.min(1, (at - gap.from) / (gap.to - gap.from));
      x += (inside * bands) / idle.length;
      cursor = gap.to;
    }
    return x + Math.max(0, at - cursor) * perMs;
  };
  return (ts) => {
    const x = position(Date.parse(ts));
    return Number.isFinite(x) ? Math.min(100, Math.max(0, x)) : 0;
  };
}

export type HourMark = { x: number; label: string };

/** Whole IST hours outside the bands, far enough apart to be read. */
export function hourMarks(from: number, to: number, idle: Stretch[] = []): HourMark[] {
  if (!(to > from)) return [];
  const scale = scaleOf(from, to, idle);
  const marks: HourMark[] = [];
  const first = Math.ceil((from + IST_OFFSET) / HOUR) * HOUR - IST_OFFSET;
  for (let at = first; at <= to; at += HOUR) {
    const ts = new Date(at).toISOString();
    const x = scale(ts);
    const hidden = idle.some((gap) => at > gap.from && at < gap.to);
    const crowded = x - (marks.at(-1)?.x ?? -HOUR_SPACING) < HOUR_SPACING;
    if (!hidden && !crowded) marks.push({ x, label: formatClock(ts).replace(" IST", "") });
  }
  return marks;
}

type Placed = Pick<Band, "text" | "row" | "left">;

/** The first of two rows with room under the band, trying the full label first. */
function place(texts: string[], middle: number, ends: [number, number]): Placed {
  for (const text of texts) {
    const width = text.length * LETTER_WIDTH;
    const left = Math.max(0, Math.min(middle - width / 2, 100 - width));
    const row = ([0, 1] as const).find((index) => left >= ends[index]);
    if (row === undefined) continue;
    ends[row] = left + width + 1;
    return { text, row, left };
  }
  return { text: "", row: null, left: 0 };
}

export function bandsOf(idle: Stretch[], scale: Scale): Band[] {
  const ends: [number, number] = [0, 0];
  return idle.map(({ from, to, nothingLeft }) => {
    const ts = new Date(from).toISOString();
    const x = scale(ts);
    const width = scale(new Date(to).toISOString()) - x;
    const length = shortLength(to - from);
    const label = nothingLeft ? `Nothing left to fix, ${length}` : `Quiet for ${length}`;
    return { x, width, ts, label, ...place([label, length], x + width / 2, ends) };
  });
}
