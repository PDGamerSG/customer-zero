// Where every envelope and group name goes, in CSS pixels.
import type { Group, SortBy } from "./wall-groups.ts";

export type Point = { x: number; y: number };

export type WallLabel = { text: string; x: number; y: number; width: number; height: number };

export type WallLayout = {
  points: Point[];
  cell: { width: number; height: number };
  labels: WallLabel[];
  height: number;
};

const GAP = 16;
const PHONE = 600;
/** Between a name and its envelopes. */
const NAME_GAP = 6;
/** Room for two lines of a name; the two result names need only one. */
const LABEL: Record<SortBy, number> = { email: 48, customer: 48, result: 27 };
const MIN_BLOCK: Record<SortBy, number> = { email: 140, customer: 260, result: Infinity };
const STAGGER_SECONDS = 0.25;

function cellFor(width: number): WallLayout["cell"] {
  const wanted = width < PHONE ? 14 : 20;
  return { width: wanted, height: wanted * 0.75 };
}

/** The largest part of the count, so one customer's envelopes fall in one column. */
function lineUp(count: number): number {
  for (let part = Math.floor(count / 2); part > 1; part -= 1) {
    if (count % part === 0) return part;
  }
  return count;
}

export function layoutWall(groups: Group[], sort: SortBy, width: number, customers = 0): WallLayout {
  const cell = cellFor(width);
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_BLOCK[sort] + GAP)));
  const block = (width - GAP * (columns - 1)) / columns;
  const fits = Math.max(1, Math.floor(block / cell.width));
  const narrow = sort === "email" && width < PHONE && customers > 0;
  const perRow = narrow ? Math.min(fits, lineUp(customers)) : fits;
  const head = LABEL[sort];
  const points: Point[] = [];
  const labels: WallLabel[] = [];
  let top = 0;
  let rowHeight = 0;
  groups.forEach(({ label, members }, index) => {
    const column = index % columns;
    if (column === 0 && index > 0) {
      top += rowHeight + GAP;
      rowHeight = 0;
    }
    const left = column * (block + GAP);
    labels.push({ text: label, x: left, y: top, width: block, height: head - NAME_GAP });
    members.forEach((member, at) => {
      points[member] = {
        x: left + (at % perRow) * cell.width,
        y: top + head + Math.floor(at / perRow) * cell.height,
      };
    });
    rowHeight = Math.max(rowHeight, head + Math.ceil(members.length / perRow) * cell.height);
  });
  return { points, cell, labels, height: top + rowHeight };
}

/** The envelope whose middle is closest to the pointer, or -1 when none is near. */
export function nearest(layout: WallLayout, x: number, y: number): number {
  const { width, height } = layout.cell;
  let best = -1;
  let distance = width * width;
  layout.points.forEach((point, at) => {
    const next = (point.x + width / 2 - x) ** 2 + (point.y + height / 2 - y) ** 2;
    if (next >= distance) return;
    best = at;
    distance = next;
  });
  return best;
}

/** Seconds each envelope waits: the further it has to go, the later it starts. */
export function staggerDelays(from: Point[], to: Point[]): number[] {
  const distances = from.map((start, at) => {
    const end = to[at] ?? start;
    return Math.hypot(end.x - start.x, end.y - start.y);
  });
  const longest = distances.reduce((max, next) => Math.max(max, next), 1);
  return distances.map((distance) => (distance / longest) * STAGGER_SECONDS);
}
