import { cutAtGrapheme } from "../echo/graphemes.ts";
import { visibleLines } from "../echo/visible-text.ts";
import { collapseWhitespace } from "../echo/window.ts";
import type { CaseRender } from "./types.ts";

const MAX_QUOTE = 200;

export function textLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => collapseWhitespace(line).trim())
    .filter((line) => line !== "");
}

/** The two views a reader can get: the text part first, then the html's visible text. */
export function viewsOf({ text, html }: CaseRender): string[][] {
  return [textLines(text), visibleLines(html)];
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
