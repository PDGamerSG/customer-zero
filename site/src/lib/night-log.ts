// Turns the text of a night.jsonl into what a page can show.
import {
  buildReportData,
  buildReportDetails,
  groupParked,
  hostileSentence,
  type NeedsYouGroup,
} from "../../../src/report.ts";
import type { LoggedEvent } from "../../../src/runlog.ts";
import { buildItems, type NightItem } from "./night-items.ts";
import { parseLog, type Stamp } from "./night-parse.ts";

export type { NightEvent, NightItem, NightVerdict, Outcome } from "./night-items.ts";

const QUIET_MS = 5 * 60 * 1000;

export type NightTotals = {
  pairsRendered: number;
  clean: number;
  findings: number;
  fixesMerged: number;
  parked: number;
  gateRejections: number;
  restarts: number;
  costUsd: number;
  resultsWithoutCost: number;
};

export type Restart = { ts: string; line: number; silenceMs: number };

export type QuietGap = { fromTs: string; toTs: string; line: number; ms: number };

export type Night = {
  runId: string | null;
  startedAt: string | null;
  /** Null when the run has not ended: no run-end, or a resume after it. */
  endedAt: string | null;
  spanMs: number;
  totals: NightTotals;
  items: NightItem[];
  restarts: Restart[];
  skippedSteps: number;
  quietGaps: QuietGap[];
  skippedLines: number[];
  unknownKinds: Record<string, number>;
  /** Parked emails grouped by customer and reason, as the report groups them. */
  needsYou: NeedsYouGroup[];
  /** Counts of the last hostile check, in the report's words. */
  hostileLine: string | null;
};

/** Zero for a time that cannot be read, or a clock that was set back. */
function msBetween(from: string, to: string): number {
  const ms = Date.parse(to) - Date.parse(from);
  return ms > 0 ? ms : 0;
}

/** The counting rules are the report's own, so the page and the report agree. */
function totalsOf(events: LoggedEvent[]): NightTotals {
  const data = buildReportData(events, { clean: 0, fixed: 0, parked: 0, rejected: 0 });
  return {
    pairsRendered: data.pairsRendered,
    clean: data.clean,
    findings: Object.values(data.findingsByRule).reduce((total, count) => total + count, 0),
    fixesMerged: data.fixesMerged,
    parked: data.parked,
    gateRejections: data.fixesRejectedByGate,
    restarts: data.restarts,
    costUsd: data.costUsd,
    resultsWithoutCost: data.fixResultsWithoutCost,
  };
}

/** Each silence before a line, by that line's number. */
function silences(stamps: Stamp[]): QuietGap[] {
  return stamps.slice(1).map(({ ts, line }, index) => {
    const fromTs = (stamps[index] as Stamp).ts;
    return { fromTs, toTs: ts, line, ms: msBetween(fromTs, ts) };
  });
}

function endOf(events: LoggedEvent[]): string | null {
  const last = events.findLast(({ kind }) => kind === "run-end" || kind === "run-resume");
  return last?.kind === "run-end" ? last.ts : null;
}

/** A step skipped at two restarts was still only one step not repeated. */
function countSkippedSteps(events: LoggedEvent[]): number {
  const steps = events
    .filter(({ kind }) => kind === "step-skipped-already-done")
    .map(({ data }) => {
      const { itemId, epochId, stepId } = data as Record<string, unknown>;
      return JSON.stringify([itemId, epochId, stepId]);
    });
  return new Set(steps).size;
}

function hostileLineOf(events: LoggedEvent[]): string | null {
  const found = events.findLast(({ kind }) => kind === "hostile-checked");
  const data = (found?.data ?? {}) as Record<string, unknown>;
  const { passed, blockedAtInput, heldCauses } = data;
  if (![passed, blockedAtInput, heldCauses].every((count) => Number.isFinite(count))) return null;
  return `${hostileSentence(data as Parameters<typeof hostileSentence>[0])}.`;
}

export function parseNight(text: string): Night {
  const { events, stamps, skippedLines, unknownKinds } = parseLog(text);
  const gaps = silences(stamps);
  const silenceBefore = new Map(gaps.map(({ line, ms }) => [line, ms]));
  const startedAt = stamps[0]?.ts ?? null;
  const lastAt = stamps.at(-1)?.ts ?? null;
  return {
    runId: stamps[0]?.runId ?? null,
    startedAt,
    endedAt: endOf(events),
    spanMs: startedAt && lastAt ? msBetween(startedAt, lastAt) : 0,
    totals: totalsOf(events),
    items: buildItems(events),
    restarts: events
      .filter(({ kind }) => kind === "run-resume")
      .map(({ ts, line }) => ({ ts, line, silenceMs: silenceBefore.get(line) ?? 0 })),
    skippedSteps: countSkippedSteps(events),
    quietGaps: gaps.filter(({ ms }) => ms > QUIET_MS),
    skippedLines,
    unknownKinds,
    needsYou: groupParked(buildReportDetails(events).needsYou),
    hostileLine: hostileLineOf(events),
  };
}
