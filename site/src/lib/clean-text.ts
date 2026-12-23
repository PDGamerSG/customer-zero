// Text as a reader sees it: no invisible filler, and one space where there was any run of space.

/** Soft hyphen, grapheme joiner, zero width space, direction marks, word joiner and BOM. */
const FILLER = /[\u00ad\u034f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const JOINERS = /([\u200c\u200d]+)/;

/** A joiner spells something only when it stands alone between two characters. */
function dropStrayJoiners(text: string): string {
  // With a capturing split, the odd parts are the runs of joiners.
  const parts = text.split(JOINERS);
  return parts
    .map((part, index) => {
      if (index % 2 === 0) return part;
      const before = parts[index - 1]?.at(-1) ?? "";
      const after = parts[index + 1]?.charAt(0) ?? "";
      return part.length === 1 && before.trim() !== "" && after.trim() !== "" ? part : "";
    })
    .join("");
}

export function cleanText(text: string): string {
  return dropStrayJoiners(text.replace(FILLER, "")).replace(/\s+/g, " ").trim();
}

/** Every string inside a value from a log, cleaned. */
export function cleanDeep(value: unknown): unknown {
  if (typeof value === "string") return cleanText(value);
  if (Array.isArray(value)) return value.map((entry) => cleanDeep(entry));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cleanDeep(entry)]));
}
