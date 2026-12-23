// The work items of a night: which events belong together and how each one ended.
import type { EventKind, LoggedEvent } from "../../../src/runlog.ts";

export type NightEvent = {
  kind: EventKind;
  ts: string;
  line: number;
  label: string;
  detail?: string;
};

export type Outcome = "merged" | "parked" | "failed" | "open";

export type NightVerdict = { verdict: string; file: string; line: number; reason: string };

export type NightItem = {
  id: string;
  templateId: string;
  customerId: string;
  events: NightEvent[];
  outcome: Outcome;
  prUrl: string | null;
  before: string | null;
  after: string | null;
  verdict: NightVerdict | null;
  costUsd: number | null;
};

/** The data of any event, read defensively: a log is outside input. */
type Loose = Record<string, unknown>;

const LABELS: Record<EventKind, string> = {
  "run-start": "Run started",
  "run-resume": "Run resumed",
  "pair-rendered": "Email rendered",
  "pair-clean": "Nothing wrong found",
  finding: "Defect found",
  verdict: "Judged",
  "fix-start": "Fix started",
  "fix-result": "Fix finished",
  "gate-result": "Quality gate",
  "pr-opened": "Pull request opened",
  "pr-merged": "Merged",
  parked: "Parked for a person",
  "step-start": "Step started",
  "step-done": "Step finished",
  "case-checked": "Case checked",
  "step-skipped-already-done": "Step not repeated",
  "run-end": "Run ended",
};

/** Kinds that show a pair was worked on, not only looked at. */
const WORK_KINDS: ReadonlySet<EventKind> = new Set([
  "finding",
  "verdict",
  "fix-start",
  "fix-result",
  "gate-result",
  "pr-opened",
  "pr-merged",
  "parked",
]);

const dataOf = (event: LoggedEvent): Loose => event.data as Loose;

function textOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Only a GitHub address is ever turned into a link. */
function safeUrl(value: unknown): string | null {
  const url = textOf(value);
  return url?.startsWith("https://github.com/") ? url : null;
}

function labelOf(event: LoggedEvent): string {
  const data = dataOf(event);
  if (event.kind === "fix-result") return data["ok"] ? "Fix worked" : "Fix failed";
  if (event.kind !== "gate-result") return LABELS[event.kind];
  if (data["skipped"]) return "Quality gate not asked";
  return data["passed"] ? "Quality gate passed" : "Quality gate rejected";
}

function detailOf(event: LoggedEvent): string | null {
  const data = dataOf(event);
  switch (event.kind) {
    case "finding":
      return textOf(data["rule"]);
    case "verdict":
    case "parked":
      return textOf(data["reason"]);
    case "fix-result":
      return textOf(data["error"]);
    case "gate-result":
      return textOf(data["detail"]);
    case "pr-opened":
    case "pr-merged":
      return safeUrl(data["prUrl"]);
    default:
      return textOf(data["stepId"]);
  }
}

function toNightEvent(event: LoggedEvent): NightEvent {
  const { kind, ts, line } = event;
  const shown = { kind, ts, line, label: labelOf(event) };
  const detail = detailOf(event);
  return detail === null ? shown : { ...shown, detail };
}

function outcomeOf(events: LoggedEvent[]): Outcome {
  const merged = events.findLast(({ kind }) => kind === "pr-merged");
  const parked = events.findLast(({ kind }) => kind === "parked");
  if (parked && parked.line > (merged?.line ?? 0)) return "parked";
  if (merged) return "merged";
  const fix = events.findLast(({ kind }) => kind === "fix-result");
  return fix && !dataOf(fix)["ok"] ? "failed" : "open";
}

function verdictOf(events: LoggedEvent[]): NightVerdict | null {
  const found = events.findLast(({ kind }) => kind === "verdict");
  if (!found) return null;
  const { verdict, file, line, reason } = dataOf(found);
  return {
    verdict: textOf(verdict) ?? "",
    file: textOf(file) ?? "",
    line: typeof line === "number" ? line : 0,
    reason: textOf(reason) ?? "",
  };
}

function costOf(events: LoggedEvent[]): number | null {
  const costs = events
    .filter(({ kind }) => kind === "verdict" || kind === "fix-result")
    .map((event) => dataOf(event)["cost_usd"])
    .filter((cost): cost is number => Number.isFinite(cost));
  return costs.length === 0 ? null : costs.reduce((total, cost) => total + cost, 0);
}

function toItem(id: string, pair: Pair, events: LoggedEvent[]): NightItem {
  const fix = events.findLast((event) => event.kind === "fix-result" && event.data.ok);
  const urls = events.map((event) => safeUrl(dataOf(event)["prUrl"]));
  return {
    id,
    ...pair,
    events: events.map(toNightEvent),
    outcome: outcomeOf(events),
    prUrl: urls.findLast((url) => url !== null) ?? null,
    before: fix ? textOf(dataOf(fix)["before"]) : null,
    after: fix ? textOf(dataOf(fix)["after"]) : null,
    verdict: verdictOf(events),
    costUsd: costOf(events),
  };
}

type Pair = { templateId: string; customerId: string };

function pairOf(event: LoggedEvent): Pair | null {
  const { templateId, customerId } = dataOf(event);
  const template = textOf(templateId);
  const customer = textOf(customerId);
  return template && customer ? { templateId: template, customerId: customer } : null;
}

const pairKey = ({ templateId, customerId }: Pair): string =>
  JSON.stringify([templateId, customerId]);

/** The one item id seen for each pair, so an event logged without it still finds its item. */
function loneItemIds(events: LoggedEvent[]): Map<string, string> {
  const seen = new Map<string, Set<string>>();
  for (const event of events) {
    const pair = pairOf(event);
    const itemId = textOf(dataOf(event)["itemId"]);
    if (!pair || !itemId) continue;
    const key = pairKey(pair);
    seen.set(key, (seen.get(key) ?? new Set()).add(itemId));
  }
  return new Map(
    [...seen].flatMap(([key, ids]) => (ids.size === 1 ? [[key, [...ids][0] as string]] : [])),
  );
}

function itemKeyOf(event: LoggedEvent, lone: Map<string, string>): string | null {
  const itemId = textOf(dataOf(event)["itemId"]);
  if (itemId) return itemId;
  const pair = pairOf(event);
  return pair ? (lone.get(pairKey(pair)) ?? pairKey(pair)) : null;
}

/** One item for each pair that was worked on, in the order the work first appears. */
export function buildItems(events: LoggedEvent[]): NightItem[] {
  const lone = loneItemIds(events);
  const pairs = new Map<string, Pair>();
  for (const event of events) {
    const key = itemKeyOf(event, lone);
    const pair = pairOf(event);
    if (key && pair && WORK_KINDS.has(event.kind) && !pairs.has(key)) pairs.set(key, pair);
  }
  const grouped = Map.groupBy(events, (event) => itemKeyOf(event, lone));
  return Array.from(pairs, ([key, pair]) => toItem(key, pair, grouped.get(key) ?? []));
}
