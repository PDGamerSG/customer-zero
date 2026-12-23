// Where in a rendered line each finding shows, so the page can mark the place itself.
import type { CheckedFinding } from "../lib/render-check.ts";

export type Segment = { kind: "text" | "mark" | "slot"; text: string };

type Range = { from: number; to: number };

const MIN_OVERLAP = 6;
const PUNCTUATION = ",.!?;:";

/** The longest stretch where the line and the quoted text line up, in line positions. */
function overlapOf(line: string, evidence: string): Range | null {
  const text = line.toLowerCase();
  const quote = evidence.toLowerCase();
  let best: Range | null = null;
  let length = Math.min(MIN_OVERLAP, text.length) - 1;
  for (let shift = 1 - quote.length; shift < text.length; shift += 1) {
    const from = Math.max(0, shift);
    const to = Math.min(text.length, shift + quote.length);
    if (to - from <= length || text.slice(from, to) !== quote.slice(from - shift, to - shift)) continue;
    best = { from, to };
    length = to - from;
  }
  return best;
}

/** A space left before punctuation, or before a bracket that follows a comma. */
function isGapAt(line: string, at: number): boolean {
  if (line[at - 1] !== " ") return false;
  const next = line.charAt(at);
  if (next !== "" && PUNCTUATION.includes(next)) return true;
  return next === "(" && line[at - 2] === ",";
}

/** The position in the line where the empty value should have stood, or null. */
export function holeIn(line: string, evidence: string): number | null {
  const overlap = overlapOf(line, evidence);
  if (!overlap) return null;
  for (let at = Math.max(1, overlap.from); at <= overlap.to; at += 1) {
    if (isGapAt(line, at)) return at;
  }
  if (overlap.to === line.length && /\b(?:by|of|from)$/.test(line)) return line.length;
  // A sentence that starts in lower case lost its first word.
  if (overlap.from === 0 && /^[a-z]/.test(line)) return 0;
  return null;
}

function occurrences(line: string, part: string): Range[] {
  const ranges: Range[] = [];
  if (part === "") return ranges;
  for (let at = line.indexOf(part); at !== -1; at = line.indexOf(part, at + part.length)) {
    ranges.push({ from: at, to: at + part.length });
  }
  return ranges;
}

function rangesOf(line: string, finding: CheckedFinding): Range[] {
  if (finding.rule !== "empty-slot") return occurrences(line, finding.evidence);
  const at = holeIn(line, finding.evidence);
  return at === null ? [] : [{ from: at, to: at }];
}

/** The line cut into plain text, marked text and empty slots. */
export function splitMarks(line: string, findings: CheckedFinding[]): Segment[] {
  const ranges = findings
    .flatMap((finding) => rangesOf(line, finding))
    .sort((first, second) => first.from - second.from || first.to - second.to);
  const segments: Segment[] = [];
  let done = 0;
  let last = -1;
  for (const { from, to } of ranges) {
    // The text and HTML surfaces report the same place twice.
    if (from < done || from === last) continue;
    if (from > done) segments.push({ kind: "text", text: line.slice(done, from) });
    segments.push({ kind: from === to ? "slot" : "mark", text: line.slice(from, to) });
    done = to;
    last = from;
  }
  if (done < line.length) segments.push({ kind: "text", text: line.slice(done) });
  return segments;
}

export function isMarked(line: string, findings: CheckedFinding[]): boolean {
  return splitMarks(line, findings).some(({ kind }) => kind !== "text");
}
