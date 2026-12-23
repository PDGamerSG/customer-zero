// Layout arithmetic of the night line. Positions are percentages of the run's length.
import { formatClock, formatDuration } from "../lib/format.ts";
import type { NightEvent } from "../lib/night-log.ts";
import type { ItemView, Story } from "./story.ts";

const HOUR = 60 * 60 * 1000;
/** India is five and a half hours ahead of UTC, all year. */
const IST_OFFSET = 5.5 * HOUR;
const MAX_HOUR_MARKS = 8;

export type MarkShape =
  | "verdict"
  | "test"
  | "fix"
  | "fix-failed"
  | "gate-refused"
  | "gate-passed"
  | "gate-skipped"
  | "merged";

export const MARK_WORDS: Record<MarkShape, string> = {
  verdict: "Judge's ruling",
  test: "Test written",
  fix: "Fix worked",
  "fix-failed": "Fix failed",
  "gate-refused": "Quality gate refused",
  "gate-passed": "Quality gate passed",
  "gate-skipped": "Quality gate not asked",
  merged: "Merged",
};

export type Mark = { shape: MarkShape; x: number; line: number };
export type Lane = { item: ItemView; from: number; to: number; fromTs: string; toTs: string; marks: Mark[] };
export type HourMark = { x: number; label: string };
export type Gap = { x: number; width: number; label: string; ts: string };
export type Cut = { x: number; line: number; ts: string; label: string };
export type Timeline = { lanes: Lane[]; hours: HourMark[]; gaps: Gap[]; cuts: Cut[] };

type Scale = (ts: string) => number;

/** Held inside the line, so a clock that was set back cannot draw outside it. */
export function scaleOf(from: number, to: number): Scale {
  const length = Math.max(to - from, 1);
  return (ts) => {
    const x = ((Date.parse(ts) - from) / length) * 100;
    return Number.isFinite(x) ? Math.min(100, Math.max(0, x)) : 0;
  };
}

/** Whole IST hours, thinned out on a long run. */
export function hourMarks(from: number, to: number): HourMark[] {
  if (!(to > from)) return [];
  const step = Math.max(1, Math.ceil((to - from) / HOUR / MAX_HOUR_MARKS)) * HOUR;
  const first = Math.ceil((from + IST_OFFSET) / HOUR) * HOUR - IST_OFFSET;
  const scale = scaleOf(from, to);
  const marks: HourMark[] = [];
  for (let at = first; at <= to; at += step) {
    const ts = new Date(at).toISOString();
    marks.push({ x: scale(ts), label: formatClock(ts).replace(" IST", "") });
  }
  return marks;
}

const GATE_SHAPES: Record<string, MarkShape> = {
  "Quality gate passed": "gate-passed",
  "Quality gate rejected": "gate-refused",
  "Quality gate not asked": "gate-skipped",
};

export function shapeOf({ kind, label, detail }: NightEvent): MarkShape | null {
  switch (kind) {
    case "verdict":
      return "verdict";
    case "step-done":
      return detail === "prove" ? "test" : null;
    case "fix-result":
      return label === "Fix failed" ? "fix-failed" : "fix";
    case "gate-result":
      return GATE_SHAPES[label] ?? null;
    case "pr-merged":
      return "merged";
    default:
      return null;
  }
}

/** Looking at an email is the scan, not the work on it. */
const SCAN_KINDS: ReadonlySet<string> = new Set([
  "pair-rendered",
  "pair-clean",
  "finding",
  "case-checked",
  "step-skipped-already-done",
]);

function workOf(events: NightEvent[]): NightEvent[] {
  const timed = events.filter(({ ts }) => Number.isFinite(Date.parse(ts)));
  const work = timed.filter(({ kind }) => !SCAN_KINDS.has(kind));
  return work.length > 0 ? work : timed;
}

/** A hidden item's test step has no name to read, so it gets no test mark. */
function marksOf(events: NightEvent[], scale: Scale): Mark[] {
  return events.flatMap((event) => {
    const shape = shapeOf(event);
    return shape ? [{ shape, x: scale(event.ts), line: event.line }] : [];
  });
}

function laneOf(item: ItemView, scale: Scale): Lane {
  const work = workOf(item.events);
  const times = work.map(({ ts }) => Date.parse(ts));
  const iso = (ms: number): string => (Number.isFinite(ms) ? new Date(ms).toISOString() : "");
  const fromTs = iso(times.length > 0 ? Math.min(...times) : Number.NaN);
  const toTs = iso(times.length > 0 ? Math.max(...times) : Number.NaN);
  return { item, fromTs, toTs, from: scale(fromTs), to: scale(toTs), marks: marksOf(item.events, scale) };
}

export function buildTimeline({ night, items, restarts }: Story): Timeline {
  const from = Date.parse(night.startedAt ?? "");
  const to = from + night.spanMs;
  const scale = scaleOf(from, to);
  const lanes = items.map((item) => laneOf(item, scale));
  return {
    lanes: lanes.sort((a, b) => a.from - b.from),
    hours: hourMarks(from, to),
    gaps: night.quietGaps.map((gap) => ({
      x: scale(gap.fromTs),
      width: scale(gap.toTs) - scale(gap.fromTs),
      label: `Quiet for ${formatDuration(gap.ms)}`,
      ts: gap.fromTs,
    })),
    cuts: restarts.map(({ line, ts, label }) => ({ x: scale(ts), line, ts, label })),
  };
}

export type ListRow =
  | { type: "lane"; ts: string; lane: Lane }
  | { type: "cut"; ts: string; cut: Cut }
  | { type: "gap"; ts: string; gap: Gap };

/** The narrow screen's list: items, restarts and quiet gaps in time order. */
export function listRows({ lanes, cuts, gaps }: Timeline): ListRow[] {
  const rows: ListRow[] = [
    ...lanes.map((lane) => ({ type: "lane" as const, ts: lane.fromTs, lane })),
    ...cuts.map((cut) => ({ type: "cut" as const, ts: cut.ts, cut })),
    ...gaps.map((gap) => ({ type: "gap" as const, ts: gap.ts, gap })),
  ];
  return rows.sort((a, b) => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0));
}
