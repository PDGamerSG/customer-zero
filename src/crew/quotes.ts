import { cutAtGrapheme } from "../echo/graphemes.ts";
import { visibleLines } from "../echo/visible-text.ts";
import { collapseWhitespace } from "../echo/window.ts";
import type { CaseRender } from "./types.ts";

const MAX_QUOTE = 200;
// Email libraries fill the preview line with groups of invisible characters, split by spaces.
// Three groups or more are padding; one joiner inside a word or an emoji is spelling.
const PADDING_RUN =
  /[\u034f\u200b-\u200d\ufeff]+(?:[ \u00a0][\u034f\u200b-\u200d\ufeff]+){2,}[ \u00a0]?/g;
const INVISIBLE = /[\s\p{Cf}\u034f]/gu;

export function withoutPadding(line: string): string {
  return line.replace(PADDING_RUN, "").trim();
}

export function hasVisibleText(line: string): boolean {
  return line.replace(INVISIBLE, "") !== "";
}

/** A finding's evidence as it reads in lines without padding, a cut-off group at its end included. */
export function evidenceText(evidence: string): string {
  const words = withoutPadding(evidence).split(" ");
  while (words.length > 0 && !hasVisibleText(words.at(-1) ?? "")) words.pop();
  return words.join(" ");
}

export function textLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => collapseWhitespace(line).trim())
    .filter((line) => line !== "");
}

/** The two views a reader can get: the text part first, then the html's visible text. */
export function viewsOf({ text, html }: CaseRender): string[][] {
  return [textLines(text), visibleLines(html)].map((lines) =>
    lines.map(withoutPadding).filter((line) => line !== ""),
  );
}

/** The positions where two lists of lines differ. */
export function differingLines(before: string[], after: string[]): number[] {
  const length = Math.max(before.length, after.length);
  return Array.from({ length }, (_, index) => index).filter((index) => before[index] !== after[index]);
}

function quoteLine(line: string | undefined): string | null {
  return line === undefined ? null : cutAtGrapheme(line, MAX_QUOTE);
}

/** The first differing line of each side, or null when nothing visible differs. */
export function quoteChange(
  before: CaseRender,
  after: CaseRender,
): { before: string | null; after: string | null } | null {
  const afterViews = viewsOf(after);
  for (const [view, lines] of viewsOf(before).entries()) {
    const changed = afterViews[view] ?? [];
    const [first] = differingLines(lines, changed);
    if (first !== undefined) {
      return { before: quoteLine(lines[first]), after: quoteLine(changed[first]) };
    }
  }
  return null;
}
