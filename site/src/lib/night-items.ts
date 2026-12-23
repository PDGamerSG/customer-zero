// The work items of a night: which events belong together and how each one ended.
import type { EventKind, LoggedEvent } from "../../../src/runlog.ts";

export type NightEvent = {
  kind: EventKind;
  ts: string;
  line: number;
  label: string;
  detail?: string;
  handoff?: Handoff;
};

export type Handoff = { from: string; to: string; reason: string };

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
  "agent-waiting": "Waiting for the agent",
  "agent-progress": "Agent still working",
  "crew-error": "Crew error",
  "hostile-checked": "Hostile check done",
  "queue-empty": "Queue empty",
  handoff: "Handed over",
};

/** Only these make an item: a finding or a parking alone is not work on one. */
const ITEM_KINDS: ReadonlySet<EventKind> = new Set([
  "verdict",
  "fix-start",
  "fix-result",
  "gate-result",
  "pr-opened",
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

function handoffOf(event: LoggedEvent): Handoff {
  const { from, to, reason } = dataOf(event);
  return {
    from: textOf(from) ?? "someone",
    to: textOf(to) ?? "someone",
    reason: textOf(reason) ?? "",
  };
}

function handoffText({ from, to, reason }: Handoff): string {
  return reason ? `${from} to ${to}: ${reason}` : `${from} to ${to}`;
}

function detailOf(event: LoggedEvent): string | null {
  const data = dataOf(event);
  switch (event.kind) {
    case "handoff":
      return handoffText(handoffOf(event));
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
  const handoff = kind === "handoff" ? { handoff: handoffOf(event) } : {};
  const shown = { kind, ts, line, label: labelOf(event), ...handoff };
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

const itemIdOf = (event: LoggedEvent): string | null => textOf(dataOf(event)["itemId"]);

/** The values collected for each pair. */
function byPair(entries: [Pair, string][]): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const [pair, value] of entries) {
    const key = pairKey(pair);
    found.set(key, (found.get(key) ?? new Set()).add(value));
  }
  return found;
}

function only(values: Set<string> | undefined): string | null {
  return values?.size === 1 ? ([...values][0] as string) : null;
}

/** The items of a night, each under its id, or under its pair when no id was logged. */
function itemsIn(events: LoggedEvent[]): Map<string, Pair> {
  const makers = events.flatMap((event) => {
    const pair = ITEM_KINDS.has(event.kind) ? pairOf(event) : null;
    return pair ? [{ pair, itemId: itemIdOf(event) }] : [];
  });
  const ids = byPair(
    makers.flatMap(({ pair, itemId }): [Pair, string][] => (itemId ? [[pair, itemId]] : [])),
  );
  return new Map(
    makers.map(({ pair, itemId }) => [itemId ?? only(ids.get(pairKey(pair))) ?? pairKey(pair), pair]),
  );
}

/** An event without an item id joins its pair's item only when there is exactly one. */
function grouping(events: LoggedEvent[], items: Map<string, Pair>) {
  const keys = byPair([...items].map(([key, pair]): [Pair, string] => [pair, key]));
  return Map.groupBy(events, (event) => {
    const pair = pairOf(event);
    return itemIdOf(event) ?? (pair ? only(keys.get(pairKey(pair))) : null);
  });
}

/** When work on an item began: its first step or ruling, not the scan that found it. */
export function startOf(events: { kind: string; ts: string }[]): number {
  const began = events.find(({ kind }) => kind === "step-start" || kind === "verdict");
  return Date.parse((began ?? events.find(({ kind }) => ITEM_KINDS.has(kind as EventKind)))?.ts ?? "");
}

/** One item for each pair that was worked on, in the order the work began. */
export function buildItems(events: LoggedEvent[]): NightItem[] {
  const items = itemsIn(events);
  const grouped = grouping(events, items);
  return Array.from(items, ([key, pair]) => toItem(key, pair, grouped.get(key) ?? [])).sort(
    (a, b) => (startOf(a.events) || 0) - (startOf(b.events) || 0),
  );
}
