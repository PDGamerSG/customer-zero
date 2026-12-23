// Layout arithmetic of the night line. Positions are percentages of the line's width.
import { startOf } from "../lib/night-items.ts";
import { formatClock } from "../lib/format.ts";
import type { NightEvent } from "../lib/night-log.ts";
import { bandsOf, hourMarks, scaleOf, type Band, type HourMark, type Scale } from "./axis.ts";
import type { ItemView, Story } from "./story.ts";

/** Marks closer than this share one hit area, so that none hides another. */
const CLUSTER_WIDTH = 4;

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

export type Mark = { shape: MarkShape; x: number; line: number; ts: string };
export type MarkGroup = { x: number; line: number; words: string[] };
export type Lane = {
  item: ItemView;
  /** False when the item only has a ruling. */
  tried: boolean;
  from: number;
  to: number;
  fromTs: string;
  toTs: string;
  marks: Mark[];
};
export type Cut = { x: number; line: number; ts: string; label: string };
export type Timeline = { lanes: Lane[]; hours: HourMark[]; gaps: Band[]; cuts: Cut[] };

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

export function groupMarks(marks: Mark[]): MarkGroup[] {
  const groups: MarkGroup[] = [];
  for (const { shape, x, line, ts } of [...marks].sort((a, b) => a.x - b.x)) {
    const words = `${MARK_WORDS[shape]}, ${formatClock(ts)}`;
    const last = groups.at(-1);
    if (last && x - last.x < CLUSTER_WIDTH) last.words.push(words);
    else groups.push({ x, line, words: [words] });
  }
  return groups;
}

/** Looking at an email is the scan, not the work on it. */
const SCAN_KINDS: ReadonlySet<string> = new Set([
  "pair-rendered",
  "pair-clean",
  "finding",
  "case-checked",
  "step-skipped-already-done",
]);

export const JUDGED_ONLY = "Judged, no fix tried";

const FIX_KINDS: ReadonlySet<string> = new Set([
  "fix-start",
  "fix-result",
  "pr-opened",
  "gate-result",
  "pr-merged",
]);

/** A hidden item's test step has no name to read, so it gets no test mark. */
function marksOf(events: NightEvent[], scale: Scale): Mark[] {
  return events.flatMap((event) => {
    const shape = shapeOf(event);
    const { ts, line } = event;
    return shape ? [{ shape, x: scale(ts), line, ts }] : [];
  });
}

function laneOf(item: ItemView, scale: Scale): Lane {
  const times = item.events
    .filter(({ kind }) => !SCAN_KINDS.has(kind))
    .map(({ ts }) => Date.parse(ts))
    .filter((time) => Number.isFinite(time));
  const iso = (ms: number): string => (Number.isFinite(ms) ? new Date(ms).toISOString() : "");
  const fromTs = iso(startOf(item.events));
  const toTs = iso(times.length > 0 ? Math.max(...times) : Number.NaN);
  const from = scale(fromTs);
  const tried = item.events.some(({ kind }) => FIX_KINDS.has(kind));
  const to = Math.max(from, scale(toTs));
  return { item, tried, fromTs, toTs, from, to, marks: marksOf(item.events, scale) };
}

export function buildTimeline({ night, items, restarts, idle }: Story): Timeline {
  const from = Date.parse(night.startedAt ?? "");
  const to = from + night.spanMs;
  const scale = scaleOf(from, to, idle);
  return {
    // The items come in the order their work began. The sort keeps it, tried items first.
    lanes: items.map((item) => laneOf(item, scale)).sort((a, b) => Number(b.tried) - Number(a.tried)),
    hours: hourMarks(from, to, idle),
    gaps: bandsOf(idle, scale),
    cuts: restarts.map(({ line, ts, label }) => ({ x: scale(ts), line, ts, label })),
  };
}

export type ListRow =
  | { type: "lane"; ts: string; lane: Lane }
  | { type: "cut"; ts: string; cut: Cut }
  | { type: "gap"; ts: string; gap: Band }
  | { type: "judged" };

const laneRow = (lane: Lane) => ({ type: "lane" as const, ts: lane.fromTs, lane });

/**
 * The narrow screen's list: tried items, restarts and squeezed stretches in time order,
 * then the items that only have a ruling.
 */
export function listRows({ lanes, cuts, gaps }: Timeline): ListRow[] {
  const rows = [
    ...lanes.filter(({ tried }) => tried).map(laneRow),
    ...cuts.map((cut) => ({ type: "cut" as const, ts: cut.ts, cut })),
    ...gaps.map((gap) => ({ type: "gap" as const, ts: gap.ts, gap })),
  ];
  rows.sort((a, b) => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0));
  const judged = lanes.filter(({ tried }) => !tried).map(laneRow);
  return judged.length > 0 ? [...rows, { type: "judged" }, ...judged] : rows;
}
