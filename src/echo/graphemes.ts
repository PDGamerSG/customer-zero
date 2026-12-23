const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function splitGraphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

export function endsOnGraphemeBoundary(whole: string, part: string): boolean {
  if (!whole.startsWith(part)) return false;
  if (part.length === whole.length) return true;
  return segmenter.segment(whole).containing(part.length)?.index === part.length;
}
