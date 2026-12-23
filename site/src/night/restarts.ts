// What each restart kept and what it cut, and whether someone pulled the plug on purpose.
import { formatClock } from "../lib/format.ts";
import type { Restart } from "../lib/night-log.ts";
import type { Stamp } from "../lib/night-parse.ts";
import type { LoggedEvent } from "../../../src/runlog.ts";
import { plainName, templateName } from "./words.ts";

type ItemNames = { name: string; customer: string | null };

export type KeptStep = ItemNames & { step: string; line: number };

export type CutStep = KeptStep & { ranAgain: boolean };

export type RestartView = {
  ts: string;
  line: number;
  label: string;
  kept: KeptStep[];
  cut: CutStep[];
};

type Step = { kind: string; line: number; itemId: string; stepId: string; key: string };

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stepsOf(events: LoggedEvent[]): Step[] {
  return events.map((event) => {
    const data = event.data as Record<string, unknown>;
    const itemId = textOf(data["itemId"]);
    const stepId = textOf(data["stepId"]);
    const key = JSON.stringify([itemId, data["epochId"], stepId]);
    return { kind: event.kind, line: event.line, itemId, stepId, key };
  });
}

/** Started before the restart, never finished, and nothing later happened to the item first. */
function cutSteps(steps: Step[], from: number, at: number): Step[] {
  const before = steps.filter(({ line }) => line > from && line < at);
  return before.filter((start) => {
    if (start.kind !== "step-start") return false;
    return !before.some(
      (later) =>
        later.line > start.line &&
        later.itemId === start.itemId &&
        (later.kind === "step-start" || later.kind === "parked" || later.key === start.key),
    );
  });
}

/** Item ids, named by the template and customer of any event that says both. */
function namesOf(events: LoggedEvent[]): Map<string, ItemNames> {
  return new Map(
    events.flatMap((event) => {
      const data = event.data as Record<string, unknown>;
      const itemId = textOf(data["itemId"]);
      const template = textOf(data["templateId"]);
      const customer = textOf(data["customerId"]);
      if (!itemId || !template || !customer) return [];
      return [[itemId, { name: templateName(template), customer: plainName(customer) }]];
    }),
  );
}

function describe(step: Step, names: Map<string, ItemNames>): KeptStep {
  const unnamed = { name: step.itemId || "An unnamed item", customer: null };
  return {
    ...(names.get(step.itemId) ?? unnamed),
    step: plainName(step.stepId || "unnamed").toLowerCase(),
    line: step.line,
  };
}

/** The times of plug-pulled lines. A line that cannot be read says nothing. */
export function parsePlugPulls(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    try {
      const { ts, kind } = (JSON.parse(line) ?? {}) as Record<string, unknown>;
      return kind === "plug-pulled" && typeof ts === "string" ? [ts] : [];
    } catch {
      return [];
    }
  });
}

function isPlanned(restart: Restart, stamps: Stamp[], pulls: string[]): boolean {
  const last = stamps.findLast(({ line }) => line < restart.line);
  const after = Date.parse(last?.ts ?? "");
  const before = Date.parse(restart.ts);
  return pulls.map((ts) => Date.parse(ts)).some((pull) => pull > after && pull <= before);
}

type Log = { events: LoggedEvent[]; stamps: Stamp[]; restarts: Restart[]; pulls: string[] };

export function restartViews({ events, stamps, restarts, pulls }: Log): RestartView[] {
  const steps = stepsOf(events);
  const names = namesOf(events);
  return restarts.map((restart, index) => {
    const { ts, line } = restart;
    const from = restarts[index - 1]?.line ?? 0;
    const until = restarts[index + 1]?.line ?? Infinity;
    const after = steps.filter((step) => step.line > line && step.line < until);
    // "all" marks an item that another merge had fixed: no step of its own was kept.
    const skipped = after.filter(
      ({ kind, stepId }) => kind === "step-skipped-already-done" && stepId !== "all",
    );
    const kept = [...new Map(skipped.map((step) => [step.key, step])).values()];
    const cut = cutSteps(steps, from, line).map((step) => ({
      ...describe(step, names),
      ranAgain: after.some(
        (next) =>
          next.kind === "step-start" && next.itemId === step.itemId && next.stepId === step.stepId,
      ),
    }));
    const title = isPlanned(restart, stamps, pulls) ? "Planned kill" : "Killed and restarted";
    const label = `${title}, ${formatClock(ts)}`;
    return { ts, line, label, kept: kept.map((step) => describe(step, names)), cut };
  });
}
