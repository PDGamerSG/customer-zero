// The outside text of reasons and errors, made fit to read, and the parked items grouped.
import { cutAtGrapheme } from "./echo/graphemes.ts";
import { collapseWhitespace } from "./echo/window.ts";
import type { ParkedRow } from "./report.ts";

const MAX_CHARS = 300;
const CUT_NOTE = "… (the rest is in the log)";
const HOME_FOLDER = /\/(?:Users|home)\/[^/\s"'`:;,()]+/g;
const FIELD_ENDING = / \(field ([^()]*)\)$/;
/** The template name of a message in the text catalogue, which is no email. */
const CATALOGUE_ID = "catalogue";

/** One line of "Needs you": the whole text, and the reason inside it, which is outside text. */
export type NeedsYouEntry = { text: string; reason: string };

type Item = ParkedRow & { line: string; common: string; field: string | null };

export function oneLine(text: string): string {
  return collapseWhitespace(text).trim();
}

function withoutHome(text: string): string {
  return oneLine(text).replace(HOME_FOLDER, "~");
}

function shortened(text: string): string {
  return text.length <= MAX_CHARS ? text : `${cutAtGrapheme(text, MAX_CHARS)}${CUT_NOTE}`;
}

/** A reason or an error as the email shows it: no home folder, and not too long. */
export function readable(text: string): string {
  return shortened(withoutHome(text));
}

function toItem(row: ParkedRow): Item {
  const line = withoutHome(row.reason);
  const ending = FIELD_ENDING.exec(line);
  const common = ending ? line.slice(0, ending.index) : line;
  return { ...row, line, common, field: ending?.[1] ?? null };
}

function single({ templateId, customerId, line }: Item): NeedsYouEntry {
  const about =
    templateId === CATALOGUE_ID ? `Text catalogue, ${customerId}` : `${templateId} / ${customerId}`;
  const reason = shortened(line);
  return { text: `${about}: ${reason}`, reason };
}

/** Each email once, with every field named for it. */
function emailList(items: Item[]): string[] {
  return Array.from(Map.groupBy(items, ({ templateId }) => templateId), ([templateId, ofEmail]) => {
    const fields = [...new Set(ofEmail.flatMap(({ field }) => field ?? []))];
    return fields.length === 0 ? templateId : `${templateId} (${fields.join(", ")})`;
  });
}

function entryOf(items: Item[]): NeedsYouEntry {
  // Map.groupBy never makes an empty group.
  const first = items[0] as Item;
  if (items.length === 1) return single(first);
  const reason = shortened(first.common);
  const stop = /[.!?]$/.test(reason) ? "" : ".";
  const emails = emailList(items);
  const count = `${emails.length} ${emails.length === 1 ? "email" : "emails"}`;
  const text = `${count} for ${first.customerId}: ${reason}${stop} Emails: ${emails.join(", ")}`;
  return { text, reason };
}

/** Catalogue messages are no emails, so each of them stands alone. */
function groupKey({ templateId, customerId, common }: Item, index: number): string {
  return JSON.stringify(templateId === CATALOGUE_ID ? [index] : [customerId, common]);
}

/** One entry for each customer and reason, in the order of their first item. */
export function needsYouEntries(rows: ParkedRow[]): NeedsYouEntry[] {
  const items = rows.map((row) => toItem(row));
  const groups = Map.groupBy(items, (item, index) => groupKey(item, index));
  return Array.from(groups.values(), (group) => entryOf(group));
}
