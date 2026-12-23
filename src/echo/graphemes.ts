const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function splitGraphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/** The longest start of `text` of at most `max` code units that cuts no character. */
export function cutAtGrapheme(text: string, max: number): string {
  let short = "";
  for (const grapheme of splitGraphemes(text)) {
    if (short.length + grapheme.length > max) break;
    short += grapheme;
  }
  return short;
}

export function endsOnGraphemeBoundary(whole: string, part: string): boolean {
  if (!whole.startsWith(part)) return false;
  if (part.length === whole.length) return true;
  return segmenter.segment(whole).containing(part.length)?.index === part.length;
}
