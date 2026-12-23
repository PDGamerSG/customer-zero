// Turns the text of a run log into everything the page shows. Private texts are removed here,
// so no component can show them.
import { parseNight, type Night, type NightItem } from "../lib/night-log.ts";
import { parseLog } from "../lib/night-parse.ts";
import type { LoggedEvent } from "../../../src/runlog.ts";
import { parsePlugPulls, restartViews, type RestartView } from "./restarts.ts";
import { itemName } from "./words.ts";

export type ItemView = NightItem & { name: string; isPrivate: boolean };

export type Problem = { line: number; what: string; name: string | null; detail: string | null };

export type Story = {
  night: Night;
  items: ItemView[];
  restarts: RestartView[];
  wrong: Problem[];
};

const isHostile = (customerId: unknown): boolean =>
  typeof customerId === "string" && customerId.startsWith("hostile");

function toView(item: NightItem): ItemView {
  const name = itemName(item.templateId, item.customerId);
  if (!isHostile(item.customerId)) return { ...item, name, isPrivate: false };
  const events = item.events.map(({ kind, ts, line, label }) => ({ kind, ts, line, label }));
  const hidden = { before: null, after: null, verdict: null, prUrl: null };
  return { ...item, ...hidden, events, name, isPrivate: true };
}

/** The last reason an item was parked for. */
export function parkedReason(item: ItemView): string | null {
  return item.events.findLast(({ kind }) => kind === "parked")?.detail ?? null;
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** What a failed fix or a refusal was about, or null when the event is neither. */
function failureOf(event: LoggedEvent): { what: string; detail: string | null } | null {
  const data = event.data as Record<string, unknown>;
  if (event.kind === "fix-result" && !data["ok"]) {
    return { what: "Fix failed", detail: textOf(data["error"]) };
  }
  if (event.kind === "gate-result" && !data["passed"] && !data["skipped"]) {
    return { what: "Quality gate rejected", detail: textOf(data["detail"]) };
  }
  return null;
}

function problemOf(event: LoggedEvent, items: ItemView[]): Problem | null {
  const failure = failureOf(event);
  if (!failure) return null;
  const item = items.find(({ events }) => events.some(({ line }) => line === event.line));
  const { customerId } = event.data as Record<string, unknown>;
  const detail = item?.isPrivate || isHostile(customerId) ? null : failure.detail;
  return { line: event.line, what: failure.what, name: item?.name ?? null, detail };
}

function problems(events: LoggedEvent[], items: ItemView[], restarts: RestartView[]): Problem[] {
  const failures = events.map((event) => problemOf(event, items)).filter((found) => found !== null);
  const cuts = restarts.map(({ line, label }) => ({ line, what: label, name: null, detail: null }));
  return [...failures, ...cuts].sort((a, b) => a.line - b.line);
}

/** A cost that is not a number is left out, so that one odd line cannot spoil the total. */
function sound(night: Night): Night {
  const costUsd = Number(night.totals.costUsd);
  if (Number.isFinite(costUsd) && typeof night.totals.costUsd === "number") return night;
  const known = night.items.reduce((total, item) => total + (item.costUsd ?? 0), 0);
  return { ...night, totals: { ...night.totals, costUsd: known } };
}

/** Throws when the text is not a run log. */
export function readStory(text: string, supervisor = ""): Story {
  const night = sound(parseNight(text));
  if (night.runId === null) throw new Error("The file has no run log events");
  const { events, stamps } = parseLog(text);
  const items = night.items.map((item) => toView(item));
  const pulls = parsePlugPulls(supervisor);
  const restarts = restartViews({ events, stamps, restarts: night.restarts, pulls });
  return { night, items, restarts, wrong: problems(events, items, restarts) };
}
