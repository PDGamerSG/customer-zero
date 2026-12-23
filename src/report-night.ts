import type { LoggedEvent } from "./runlog.ts";

const HOUR_MS = 60 * 60 * 1000;
/** India has one time zone and no summer time. */
const IST_OFFSET_MS = 5.5 * HOUR_MS;

const IST_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** One time the run was stopped dead and resumed. */
export type Plug = {
  time: string;
  /** The step that was running, or null when none was. */
  cut: string | null;
  kept: string[];
  ranAgain: boolean;
};

export type HourRow = { hour: string; rendered: number; merged: number; restarts: number };

export function istTime(ms: number): string {
  return `${IST_FORMAT.format(ms)} IST`;
}

type Step = { itemId: string; stepId: string; epochId: string };

function stepOf({ data }: LoggedEvent): Step {
  const { itemId, stepId, epochId } = data as Record<string, unknown>;
  return { itemId: String(itemId), stepId: String(stepId), epochId: String(epochId) };
}

function isSameEpoch(first: Step, second: Step): boolean {
  return first.itemId === second.itemId && first.epochId === second.epochId;
}

function isSameStep(first: Step, second: Step): boolean {
  return isSameEpoch(first, second) && first.stepId === second.stepId;
}

function stepsOfKind(events: LoggedEvent[], kind: LoggedEvent["kind"]): Step[] {
  return events.filter((event) => event.kind === kind).map(stepOf);
}

/** Steps run one at a time, so only the last one started can have been cut. */
function cutStep(before: LoggedEvent[]): Step | null {
  const at = before.findLastIndex((event) => event.kind === "step-start");
  const started = before[at];
  if (!started) return null;
  const step = stepOf(started);
  const done = stepsOfKind(before.slice(at + 1), "step-done").some((other) => isSameStep(step, other));
  return done ? null : step;
}

/** What was not done again: the cut item's finished steps, or else those the resume skipped. */
function keptSteps(cut: Step | null, before: LoggedEvent[], after: LoggedEvent[]): string[] {
  const steps = cut
    ? stepsOfKind(before, "step-done").filter((step) => isSameEpoch(step, cut))
    : stepsOfKind(after, "step-skipped-already-done");
  return [...new Set(steps.map(({ stepId }) => stepId))];
}

function plugAt(events: LoggedEvent[], at: number, previous: number, next: number): Plug {
  const resumed = events[at] as LoggedEvent;
  // A step cut by an earlier plug is not cut again unless it was started again.
  const before = events.slice(previous + 1, at);
  const after = events.slice(at + 1, next);
  const cut = cutStep(before);
  const ranAgain = cut !== null && stepsOfKind(after, "step-start").some((step) => isSameStep(step, cut));
  return {
    time: istTime(Date.parse(resumed.ts)),
    cut: cut ? `${cut.stepId} (item ${cut.itemId})` : null,
    kept: keptSteps(cut, events.slice(0, at), after),
    ranAgain,
  };
}

export function plugsFrom(events: LoggedEvent[]): Plug[] {
  const restarts = events.flatMap((event, index) => (event.kind === "run-resume" ? [index] : []));
  return restarts.map((at, order) =>
    plugAt(events, at, restarts[order - 1] ?? -1, restarts[order + 1] ?? events.length),
  );
}

/** What an event adds to its hour, with a key so that a step logged again counts once. */
function countedAs(event: LoggedEvent): { column: "rendered" | "merged" | "restarts"; key: string } | null {
  if (event.kind === "run-resume") return { column: "restarts", key: String(event.line) };
  if (event.kind === "pair-rendered") {
    const { templateId, customerId } = event.data;
    return { column: "rendered", key: JSON.stringify([templateId, customerId]) };
  }
  if (event.kind === "pr-merged") {
    const { templateId, customerId, itemId, prUrl } = event.data;
    return { column: "merged", key: JSON.stringify([templateId, customerId, itemId, prUrl]) };
  }
  return null;
}

/** The start of the Indian clock hour a moment falls in. */
function hourOf(ms: number): number {
  return ms - ((ms + IST_OFFSET_MS) % HOUR_MS);
}

function emptyRows(hours: number[]): Map<number, HourRow> {
  const rows = new Map<number, HourRow>();
  if (hours.length === 0) return rows;
  const last = hours.reduce((latest, hour) => Math.max(latest, hour));
  const first = hours.reduce((earliest, hour) => Math.min(earliest, hour));
  for (let hour = first; hour <= last; hour += HOUR_MS) {
    rows.set(hour, { hour: istTime(hour), rendered: 0, merged: 0, restarts: 0 });
  }
  return rows;
}

/** One row for each hour from the first event to the last, quiet hours included. */
export function hoursFrom(events: LoggedEvent[]): HourRow[] {
  const hours = events.map(({ ts }) => hourOf(Date.parse(ts)));
  const rows = emptyRows(hours);
  const seen = new Set<string>();
  events.forEach((event, index) => {
    const counted = countedAs(event);
    const row = rows.get(hours[index] as number);
    if (!counted || !row) return;
    const key = JSON.stringify([counted.column, counted.key]);
    if (seen.has(key)) return;
    seen.add(key);
    row[counted.column] += 1;
  });
  return [...rows.values()];
}
