// Turns the text of a run log into everything the page shows. Private texts are removed here,
// so no component can show them.
import { parseNight, type Night, type NightItem } from "../lib/night-log.ts";
import { parseLog } from "../lib/night-parse.ts";
import { VERDICTS } from "../../../src/crew/types.ts";
import type { LoggedEvent } from "../../../src/runlog.ts";
import { idleStretches, type Stretch } from "./axis.ts";
import { parsePlugPulls, restartViews, type RestartView } from "./restarts.ts";
import { NOT_RECORDED, plainName, PRIVATE_TEXT, templateName } from "./words.ts";

export type ItemView = NightItem & { name: string; customer: string; isPrivate: boolean };

/** One thing that needs a person: the parked emails of one customer for one reason. */
export type NeedView = {
  key: string;
  count: number;
  customer: string;
  reason: string;
  names: string[];
  isPrivate: boolean;
  /** Texts in the app's own catalogue, which are no emails. */
  inApp: boolean;
};

export type Problem = {
  line: number;
  what: string;
  name: string | null;
  customer: string | null;
  detail: string | null;
};

export type Story = {
  night: Night;
  items: ItemView[];
  needs: NeedView[];
  restarts: RestartView[];
  wrong: Problem[];
  idle: Stretch[];
};

const isHostile = (customerId: unknown): boolean =>
  typeof customerId === "string" && customerId.startsWith("hostile");

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A hidden event keeps who handed over to whom, but not why. */
function hiddenEvent({ kind, ts, line, label, handoff }: NightItem["events"][number]) {
  const event = { kind, ts, line, label };
  return handoff ? { ...event, handoff: { ...handoff, reason: "" } } : event;
}

function toView(item: NightItem): ItemView {
  const named = { name: templateName(item.templateId), customer: plainName(item.customerId) };
  if (!isHostile(item.customerId)) return { ...item, ...named, isPrivate: false };
  const events = item.events.map((event) => hiddenEvent(event));
  const hidden = { before: null, after: null, verdict: null, prUrl: null };
  return { ...item, ...hidden, ...named, events, isPrivate: true };
}

const VERDICT_CODE = new RegExp(`^(?:${VERDICTS.join("|")}):\\s*`);

/** A reason as a sentence, without the verdict code the crew puts before it. */
function shownReason(reason: string): string {
  const text = reason.replace(VERDICT_CODE, "");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : NOT_RECORDED;
}

function needsOf({ needsYou }: Night): NeedView[] {
  return needsYou.map(({ count, customerId, reason, templates }, index) => {
    const isPrivate = isHostile(customerId);
    return {
      key: String(index),
      count,
      customer: plainName(textOf(customerId)),
      reason: isPrivate ? PRIVATE_TEXT : shownReason(textOf(reason)),
      names: templates.map((id) => templateName(textOf(id))).filter(Boolean),
      isPrivate,
      inApp: templates.length > 0 && templates.every((id) => id === "catalogue"),
    };
  });
}

type Failure = { what: string; detail: string };

/** What a failed fix, a refusal or a crew error was about, or null for any other event. */
function failureOf(event: LoggedEvent): Failure | null {
  const data = event.data as Record<string, unknown>;
  if (event.kind === "fix-result" && !data["ok"]) {
    return { what: "Fix failed", detail: textOf(data["error"]) };
  }
  if (event.kind === "gate-result" && !data["passed"] && !data["skipped"]) {
    return { what: "Quality gate rejected", detail: textOf(data["detail"]) };
  }
  if (event.kind === "crew-error") {
    const parts = [textOf(data["where"]), textOf(data["message"])];
    return { what: "Crew error", detail: parts.filter(Boolean).join(": ") };
  }
  return null;
}

/** A crew error names its item only in its text, as "item <id>". */
function isAbout(item: ItemView, event: LoggedEvent): boolean {
  const { where } = event.data as Record<string, unknown>;
  return where === `item ${item.id}` || item.events.some(({ line }) => line === event.line);
}

function problemOf(event: LoggedEvent, items: ItemView[]): Problem | null {
  const failure = failureOf(event);
  if (!failure) return null;
  const item = items.find((one) => isAbout(one, event));
  const { customerId } = event.data as Record<string, unknown>;
  const hidden = item?.isPrivate || isHostile(customerId);
  return {
    line: event.line,
    what: failure.what,
    name: item?.name ?? null,
    customer: item?.customer ?? null,
    detail: hidden ? null : failure.detail || null,
  };
}

function problems(events: LoggedEvent[], items: ItemView[], restarts: RestartView[]): Problem[] {
  const failures = events.map((event) => problemOf(event, items)).filter((found) => found !== null);
  const none = { name: null, customer: null, detail: null };
  const cuts = restarts.map(({ line, label }) => ({ ...none, line, what: label }));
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
  const from = Date.parse(night.startedAt ?? "");
  return {
    night,
    items,
    needs: needsOf(night),
    restarts,
    wrong: problems(events, items, restarts),
    idle: idleStretches(events, from, from + night.spanMs),
  };
}
