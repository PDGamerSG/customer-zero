import { restartsOf } from "./recount.ts";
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

export type HourRow = {
  hour: string;
  emails: number;
  /** True when `emails` counts the emails checked, false when it counts those rendered. */
  checked: boolean;
  merged: number;
  restarts: number;
};

export function istTime(ms: number): string {
  return `${IST_FORMAT.format(ms)} IST`;
}

/** The restarts as the recount sees them, so that the two cannot disagree. */
export function plugsFrom(events: LoggedEvent[]): Plug[] {
  return restartsOf(events).map(({ at, cutStep, skipped, ranAgain }) => ({
    time: istTime(Date.parse(at)),
    cut: cutStep,
    kept: skipped,
    ranAgain,
  }));
}

type Count = { column: "emails" | "merged" | "restarts"; key: string; amount: number };

/** What an event adds to its hour, with a key so that a step logged again counts once. */
function countedAs(event: LoggedEvent, checked: boolean): Count | null {
  const line = String(event.line);
  if (event.kind === "run-resume") return { column: "restarts", key: line, amount: 1 };
  if (event.kind === "case-checked") return { column: "emails", key: line, amount: event.data.pairs };
  if (event.kind === "pair-rendered" && !checked) {
    const { templateId, customerId } = event.data;
    return { column: "emails", key: JSON.stringify([templateId, customerId]), amount: 1 };
  }
  if (event.kind === "pr-merged") {
    const { templateId, customerId, itemId, prUrl } = event.data;
    return { column: "merged", key: JSON.stringify([templateId, customerId, itemId, prUrl]), amount: 1 };
  }
  return null;
}

/** The start of the Indian clock hour a moment falls in. */
function hourOf(ms: number): number {
  return ms - ((ms + IST_OFFSET_MS) % HOUR_MS);
}

function emptyRows(hours: number[], checked: boolean): Map<number, HourRow> {
  const rows = new Map<number, HourRow>();
  // With no hours, the first is after the last, so there are no rows.
  const last = hours.reduce((latest, hour) => Math.max(latest, hour), -Infinity);
  const first = hours.reduce((earliest, hour) => Math.min(earliest, hour), Infinity);
  for (let hour = first; hour <= last; hour += HOUR_MS) {
    rows.set(hour, { hour: istTime(hour), emails: 0, checked, merged: 0, restarts: 0 });
  }
  return rows;
}

/** One row for each hour from the first event to the last, quiet hours included. */
export function hoursFrom(events: LoggedEvent[]): HourRow[] {
  // Later passes log no pair-rendered for settled pairs, so the checked cases tell more.
  const checked = events.some(({ kind }) => kind === "case-checked");
  const hours = events.map(({ ts }) => hourOf(Date.parse(ts)));
  const rows = emptyRows(hours, checked);
  const seen = new Set<string>();
  events.forEach((event, index) => {
    const counted = countedAs(event, checked);
    const row = rows.get(hours[index] as number);
    if (!counted || !row) return;
    const key = JSON.stringify([counted.column, counted.key]);
    if (seen.has(key)) return;
    seen.add(key);
    row[counted.column] += counted.amount;
  });
  return [...rows.values()];
}
