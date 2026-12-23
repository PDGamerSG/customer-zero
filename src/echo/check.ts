import { endsOnGraphemeBoundary } from "./graphemes.ts";
import { visibleText } from "./visible-text.ts";
import { collapseWhitespace, markerFor, markerWindows, type MarkerWindow } from "./window.ts";

export const ECHO_RULES = [
  { id: "value-missing", description: "A supplied value does not appear whole in the output." },
  { id: "value-cut", description: "A value was cut short between two characters." },
  { id: "value-cut-mid-character", description: "A value was cut in the middle of a character." },
  { id: "empty-slot", description: "An empty value left a hole in the surrounding text." },
  { id: "sample-default-leak", description: "A template sample value stands in for an empty one." },
  { id: "raw-placeholder", description: "Visible text shows an unrendered tag or a code value." },
] as const;

export type RuleId = (typeof ECHO_RULES)[number]["id"];

const SURFACES = ["subject", "text", "html"] as const;
type Where = (typeof SURFACES)[number];

type Rendered = { subject?: string; text: string; html: string };

export type EchoInput = {
  templateId: string;
  customerId: string;
  values: Record<string, string | null>;
  markerOutput: Rendered;
  output: Rendered;
  sampleDefaults: string[];
};

export type Finding = {
  rule: RuleId;
  field: string | null;
  where: Where;
  evidence: string;
  message: string;
};

type Surface = {
  where: Where;
  marker: string;
  output: string;
  /** Every value as it should read, with null as "". */
  values: Record<string, string>;
  /** Fields whose marker appears on this surface. */
  fields: string[];
  emptyFields: string[];
  sampleDefaults: string[];
};

type Cut = { shown: string; midCharacter: boolean };

const RAW_WORDS = /\bundefined\b|\[object Object\]|\bNaN\b|\bInvalid Date\b/g;
const RAW_TAGS = /\$\{[\w.]+\}|\{\{[\w.]+\}\}|\{[\w.]+\}/g;

function normalize(text: string): string {
  return collapseWhitespace(text).trim();
}

function compareText(first: string, second: string): number {
  return first.localeCompare(second, "en");
}

function finding(
  surface: Surface,
  rule: RuleId,
  field: string | null,
  evidence: string,
  message: string,
): Finding {
  return { rule, field, where: surface.where, evidence, message };
}

function positionsAfter(output: string, before: string): number[] {
  if (before === "") return [0];
  const positions: number[] = [];
  for (let at = output.indexOf(before); at !== -1; at = output.indexOf(before, at + 1)) {
    positions.push(at + before.length);
  }
  return positions;
}

function sharedPrefixLength(first: string, second: string): number {
  let length = 0;
  while (length < first.length && first[length] === second[length]) length += 1;
  return length;
}

/** A part of the value standing where one marker occurrence says the whole value belongs. */
function cutAt(output: string, value: string, { before }: MarkerWindow): Cut | null {
  const positions = positionsAfter(output, before);
  if (positions.some((at) => output.startsWith(value, at))) return null;
  const lengths = positions.map((at) => sharedPrefixLength(value, output.slice(at)));
  const length = Math.max(0, ...lengths);
  if (length === 0) return null;
  const shown = value.slice(0, length);
  const end = (positions[lengths.indexOf(length)] ?? 0) + length;
  const midCharacter = output[end] === "\ufffd" || !endsOnGraphemeBoundary(value, shown);
  return { shown, midCharacter };
}

function findCut(surface: Surface, field: string): Cut | null {
  const value = surface.values[field] ?? "";
  if (value === "") return null;
  const cuts = markerWindows(surface.marker, field, surface.values)
    .map((window) => cutAt(surface.output, value, window))
    .filter((cut) => cut !== null);
  return cuts.find((cut) => cut.midCharacter) ?? cuts[0] ?? null;
}

function checkValueMissing(surface: Surface): Finding[] {
  return surface.fields
    .filter((field) => {
      const value = surface.values[field] ?? "";
      return value !== "" && !surface.output.includes(value) && !findCut(surface, field);
    })
    .map((field) => {
      const value = surface.values[field] ?? "";
      return finding(surface, "value-missing", field, value, `The value of ${field} is missing`);
    });
}

function checkValueCut(surface: Surface): Finding[] {
  return surface.fields.flatMap((field) => {
    const cut = findCut(surface, field);
    if (!cut) return [];
    const rule = cut.midCharacter ? "value-cut-mid-character" : "value-cut";
    return [finding(surface, rule, field, cut.shown, `The value of ${field} is cut short`)];
  });
}

/** What the output would read if the marker were simply removed, or null if it leaves a hole. */
function holeAt(output: string, { before, after }: MarkerWindow): string | null {
  const expected = normalize(before + after);
  if (expected === "") return null;
  // With nothing on one side, the text must sit at that end of the surface.
  if (before.trim() === "") return output.startsWith(expected) ? expected : null;
  if (after.trim() === "") return output.endsWith(expected) ? expected : null;
  return output.includes(expected) ? expected : null;
}

function checkEmptySlot(surface: Surface): Finding[] {
  return surface.emptyFields.flatMap((field) => {
    const hole = markerWindows(surface.marker, field, surface.values)
      .map((window) => holeAt(surface.output, window))
      .find((expected) => expected !== null);
    if (hole === undefined) return [];
    return [finding(surface, "empty-slot", field, hole, `Nothing fills the place of ${field}`)];
  });
}

/** The empty field a leaked sample stands in for, or null when it cannot be told apart. */
function leakedField(surface: Surface, sample: string): string | null {
  const [only, ...others] = surface.emptyFields;
  if (others.length === 0) return only ?? null;
  const inPlace = surface.emptyFields.find((field) =>
    markerWindows(surface.marker, field, surface.values).some(({ before, after }) =>
      surface.output.includes(normalize(before + sample + after)),
    ),
  );
  return inPlace ?? null;
}

function checkSampleDefaultLeak(surface: Surface): Finding[] {
  if (surface.emptyFields.length === 0) return [];
  const supplied = Object.values(surface.values);
  return [...new Set(surface.sampleDefaults.map((sample) => normalize(sample)))]
    .filter(
      (sample) =>
        sample.length >= 4 &&
        surface.output.includes(sample) &&
        // Fixed template wording and our own values are not leaks.
        !surface.marker.includes(sample) &&
        !supplied.some((value) => value.includes(sample)),
    )
    .map((sample) => {
      const field = leakedField(surface, sample);
      return finding(surface, "sample-default-leak", field, sample, "A sample value is showing");
    });
}

function checkRawPlaceholder(surface: Surface): Finding[] {
  const supplied = Object.values(surface.values);
  const words = surface.output.match(RAW_WORDS) ?? [];
  const tags = (surface.output.match(RAW_TAGS) ?? []).filter(
    (tag) => !supplied.some((value) => value.includes(tag)),
  );
  return [...new Set([...words, ...tags])].map((raw) => {
    const name = raw.replace(/[${}]/g, "");
    const field = Object.hasOwn(surface.values, name) ? name : null;
    return finding(surface, "raw-placeholder", field, raw, `Unrendered text ${raw} is visible`);
  });
}

const CHECKS = [
  checkValueMissing,
  checkValueCut,
  checkEmptySlot,
  checkSampleDefaultLeak,
  checkRawPlaceholder,
];

function surfaceText(rendered: Rendered, where: Where): string {
  if (where === "html") return visibleText(rendered.html);
  return normalize(rendered[where] ?? "");
}

function buildSurface(input: EchoInput, where: Where): Surface {
  const marker = surfaceText(input.markerOutput, where);
  const entries = Object.entries(input.values);
  const values = Object.fromEntries(entries.map(([field, raw]) => [field, normalize(raw ?? "")]));
  const fields = Object.keys(values).filter((field) => marker.includes(markerFor(field)));
  const emptyFields = fields
    .filter((field) => input.values[field] === "" || input.values[field] === null)
    .sort(compareText);
  const output = surfaceText(input.output, where);
  const { sampleDefaults } = input;
  return { where, marker, output, values, fields, emptyFields, sampleDefaults };
}

function compareFindings(first: Finding, second: Finding): number {
  const rank = (rule: RuleId): number => ECHO_RULES.findIndex(({ id }) => id === rule);
  return (
    rank(first.rule) - rank(second.rule) ||
    compareText(first.field ?? "", second.field ?? "") ||
    SURFACES.indexOf(first.where) - SURFACES.indexOf(second.where) ||
    compareText(first.evidence, second.evidence)
  );
}

export function runEchoCheck(input: EchoInput): Finding[] {
  return SURFACES.filter((where) => input.output[where] !== undefined)
    .map((where) => buildSurface(input, where))
    .flatMap((surface) => CHECKS.flatMap((check) => check(surface)))
    .sort(compareFindings);
}
