import { cutAtGrapheme } from "../echo/graphemes.ts";
import { visibleLines } from "../echo/visible-text.ts";
import { collapseWhitespace } from "../echo/window.ts";
import type { CaseRender } from "./types.ts";

const MAX_QUOTE = 200;
// Email libraries fill the preview line with groups of invisible characters, split by spaces.
// Three groups or more are padding; one joiner inside a word or an emoji is spelling.
const PADDING = new Set(["\u034f", "\u200b", "\u200c", "\u200d", "\ufeff"]);
const GAPS = new Set([" ", "\u00a0"]);
const INVISIBLE = /[\s\p{Cf}\u034f]/gu;

function groupEnd(line: string, from: number): number {
  let end = from;
  while (PADDING.has(line.charAt(end))) end += 1;
  return end;
}

/** The groups that start at `from`, each one single gap after the last. */
function paddingRun(line: string, from: number): { end: number; groups: number } {
  let end = groupEnd(line, from);
  let groups = 1;
  while (GAPS.has(line.charAt(end)) && PADDING.has(line.charAt(end + 1))) {
    end = groupEnd(line, end + 1);
    groups += 1;
  }
  return { end, groups };
}

// A linear scan: a regular expression for these runs takes quadratic time on a long line.
function dropPadding(line: string): string {
  let kept = "";
  let at = 0;
  while (at < line.length) {
    const { end, groups } = PADDING.has(line.charAt(at))
      ? paddingRun(line, at)
      : { end: at + 1, groups: 0 };
    if (groups < 3) kept += line.slice(at, end);
    // A dropped run takes the gap after it along.
    at = groups >= 3 && GAPS.has(line.charAt(end)) ? end + 1 : end;
  }
  return kept;
}

export function withoutPadding(line: string): string {
  return dropPadding(line).trim();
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
