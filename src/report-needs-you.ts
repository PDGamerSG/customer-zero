// The outside text of reasons and errors, made fit to read, and the entries of "Needs you".
import { cutAtGrapheme } from "./echo/graphemes.ts";
import { collapseWhitespace } from "./echo/window.ts";
import { groupParked, type NeedsYouGroup, type ParkedRow } from "./report.ts";

const MAX_CHARS = 300;
const CUT_NOTE = "… (the rest is in the log)";
const HOME_FOLDER = /\/(?:Users|home)\/[^/\s"'`:;,()]+/g;
/** The template name of a message in the text catalogue, which is no email. */
const CATALOGUE_ID = "catalogue";
const CATALOGUE_NAME = "Text catalogue";

/** One line of "Needs you": the whole text, and the reason inside it, which is outside text. */
export type NeedsYouEntry = { text: string; reason: string };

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

function templateName(templateId: string): string {
  return templateId === CATALOGUE_ID ? CATALOGUE_NAME : templateId;
}

function entryOf({ count, customerId, reason, templates }: NeedsYouGroup): NeedsYouEntry {
  const shown = readable(reason);
  const catalogue = templates.every((id) => id === CATALOGUE_ID);
  if (count === 1) {
    const about = catalogue ? `${CATALOGUE_NAME}, ` : `${templates.join("")} / `;
    return { text: `${about}${customerId}: ${shown}`, reason: shown };
  }
  if (catalogue) {
    return { text: `${CATALOGUE_NAME}, ${customerId}: ${count} parked items: ${shown}`, reason: shown };
  }
  const stop = /[.!?]$/.test(shown) ? "" : ".";
  const emails = templates.map((id) => templateName(id)).join(", ");
  const text = `${count} parked items for ${customerId}: ${shown}${stop} Emails: ${emails}`;
  return { text, reason: shown };
}

/** One entry for each group of report.md, in the same order. */
export function needsYouEntries(rows: ParkedRow[]): NeedsYouEntry[] {
  return groupParked(rows).map((group) => entryOf(group));
}
