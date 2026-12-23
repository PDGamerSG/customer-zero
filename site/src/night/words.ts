// The sentences and names on the page, built from the numbers of a run.
import { formatClock, formatDuration, formatMoney } from "../lib/format.ts";
import type { Night } from "../lib/night-log.ts";

export const PRIVATE_TEXT = "A security check found something here. Details are kept private.";
export const NO_END_TEXT = "This run has no end line. It may still be going, or it was stopped.";
export const NOT_A_LOG_TEXT = "This file is not a run log. Choose a night.jsonl from a runs folder.";
export const NOT_RECORDED = "not recorded";

/** "document-invite.first-send" reads "Document invite first send". */
export function plainName(id: string): string {
  const words = id.split(/[-_.\s]+/).filter(Boolean).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function itemName(templateId: string, customerId: string): string {
  return `${plainName(templateId)}, ${plainName(customerId).toLowerCase()}`;
}

export function resultSentence(merged: number, parked: number): string {
  const fixes = `${merged === 0 ? "No" : merged} ${merged === 1 ? "fix" : "fixes"} merged`;
  return `${fixes}, ${parked === 0 ? "none" : parked} left for you.`;
}

export function cutLinesNote(count: number): string {
  return count === 1
    ? "1 line was cut off by a restart and is not counted."
    : `${count} lines were cut off by a restart and are not counted.`;
}

function spent({ totals }: Night): string {
  const money = `${formatMoney(totals.costUsd)} spent`;
  const missing = totals.resultsWithoutCost;
  if (missing === 0) return money;
  return `${money}, cost not recorded for ${missing} ${missing === 1 ? "result" : "results"}`;
}

/** Start and end in IST, how long it took, and what it cost. */
export function timingLine(night: Night): string {
  const start = formatClock(night.startedAt ?? "");
  const when = night.endedAt ? `${start} to ${formatClock(night.endedAt)}` : `From ${start}`;
  return `${when}, ${formatDuration(night.spanMs)}, ${spent(night)}.`;
}
