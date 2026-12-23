// The sentences and names on the page, built from the numbers of a run.
import { formatClock, formatDuration, formatMoney } from "../lib/format.ts";
import type { Night } from "../lib/night-log.ts";

export const PRIVATE_TEXT = "A security check found something here. Details are kept private.";
export const NO_END_TEXT = "This run has no end line. It may still be going, or it was stopped.";
export const NOT_A_LOG_TEXT = "This file is not a run log. Choose a night.jsonl from a runs folder.";
export const NOT_RECORDED = "not recorded";

/** "no-name" reads "No name". */
export function plainName(id: string): string {
  const words = id
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => (word.toLowerCase() === "2fa" ? "2FA" : word))
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "document-invite.first-send" reads "Document invite, first send". */
export function templateName(id: string): string {
  const [template = "", ...cases] = id.split(".").filter(Boolean);
  const rest = cases.map((part) => plainName(part)).join(" ");
  const name = plainName(template);
  return rest ? `${name}, ${rest.charAt(0).toLowerCase()}${rest.slice(1)}` : name;
}

/** `left` is the number of groups of parked emails, by customer and reason. */
export function resultSentence(merged: number, left: number): string {
  const fixes = `${merged === 0 ? "No" : merged} ${merged === 1 ? "fix" : "fixes"} merged`;
  return `${fixes}, ${left === 0 ? "none" : left} left for you.`;
}

export function emailCount(count: number): string {
  return count === 1 ? "1 email" : `${count} emails`;
}

export function needCount(count: number, inApp: boolean): string {
  if (!inApp) return emailCount(count);
  return count === 1 ? "1 text in the app" : `${count} texts in the app`;
}

const LONG_TEXT = 220;

/** The start of a long text, ending at a word, or null when the text is short enough. */
export function headOf(text: string): string | null {
  if (text.length <= LONG_TEXT) return null;
  const space = text.lastIndexOf(" ", LONG_TEXT);
  return text.slice(0, space > 0 ? space : LONG_TEXT);
}

/** Hours and minutes, without seconds. */
export function shortLength(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${minutes % 60}m`;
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
