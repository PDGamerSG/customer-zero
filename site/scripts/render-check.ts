// Turns rendered lines into the data the home page shows. No file work here.
import type { Customer } from "../../src/customers.ts";
import { cutAtGrapheme } from "../../src/echo/graphemes.ts";
import { visibleLines, visibleText } from "../../src/echo/visible-text.ts";
import { groupFindings, inspect, type TargetFinding, type TargetLine } from "../../src/target.ts";
import type { CheckedEmail, RenderCheck } from "../src/lib/render-check.ts";

const MAX_LINES = 8;
const MAX_LINE = 220;
/** Soft hyphen, grapheme joiner, zero width space, direction marks, word joiner and BOM. */
const FILLER = /[\u00ad\u034f\u200b\u200e\u200f\u2060\ufeff]/g;
const JOINERS = /([\u200c\u200d]+)/;

export type Conversion = { check: RenderCheck; leftOut: number };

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

/** Text as a reader sees it. A space left where a value should be stays. */
function cleanLine(text: string): string {
  return dropStrayJoiners(text.replace(FILLER, "")).replace(/\s+/g, " ").trim();
}

function titleOf(html: string): string {
  const open = /<title(?:\s[^<>]*)?>/i.exec(html);
  if (!open) return "";
  const from = open.index + open[0].length;
  const to = html.indexOf("<", from);
  return cleanLine(visibleText(html.slice(from, to === -1 ? html.length : to)));
}

function bodyOf(line: TargetLine): { title: string; lines: string[] } {
  if ("error" in line) return { title: "", lines: [] };
  const title = titleOf(line.output.html);
  const shown = visibleLines(line.output.html).map(cleanLine);
  // The title has its own field, so it does not take one of the lines.
  if (title !== "" && shown[0] === title) shown.shift();
  const lines = shown
    .filter((text) => text !== "")
    .slice(0, MAX_LINES)
    .map((text) => cutAtGrapheme(text, MAX_LINE));
  return { title, lines };
}

/** The position of `value` in `list`, adding it when new. */
function indexIn(list: string[], value: string): number {
  const at = list.indexOf(value);
  return at === -1 ? list.push(value) - 1 : at;
}

/** Hostile results are private, so a line is kept only when its customer is known not to be one. */
function publicLines(lines: TargetLine[], customers: Map<string, Customer>): TargetLine[] {
  return lines.filter(({ customerId, customerKind }) => {
    const customer = customers.get(customerId);
    if (!customer) throw new Error(`Unknown customer in the render lines: ${customerId}`);
    return customer.kind !== "hostile" && customerKind !== "hostile";
  });
}

function targetOf(lines: TargetLine[]): string {
  const [first, ...others] = new Set(lines.map(({ target }) => target));
  if (first === undefined || others.length > 0) {
    throw new Error("The render lines must come from exactly one target");
  }
  return first;
}

export function toRenderCheck(all: TargetLine[], known: Customer[]): Conversion {
  const byId = new Map(known.map((customer) => [customer.id, customer]));
  const lines = publicLines(all, byId);
  const target = targetOf(lines);
  const cases: string[] = [];
  const ids: string[] = [];
  const langs: string[] = [];
  const findings: TargetFinding[] = [];
  const emails = lines.map((line): CheckedEmail => {
    const found = inspect([line]);
    findings.push(...found);
    return {
      c: indexIn(cases, line.caseId),
      u: indexIn(ids, line.customerId),
      l: indexIn(langs, line.lang),
      ...bodyOf(line),
      // The checker quotes the raw text around a defect, filler included.
      findings: found.map(({ rule, where, evidence }) => ({
        rule,
        where,
        evidence: cleanLine(evidence),
      })),
    };
  });
  const customers = ids.map((id) => {
    const { name, note } = byId.get(id) as Customer;
    return { id, name, note };
  });
  const totals = {
    emails: emails.length,
    broken: emails.filter((email) => email.findings.length > 0).length,
    findings: findings.length,
    workItems: groupFindings(findings).length,
  };
  const check = { target, cases, customers, langs, totals, emails };
  return { check, leftOut: all.length - lines.length };
}

/** One TargetLine per non-blank line. A line that is not one stops the build. */
export function parseRenderLines(content: string): TargetLine[] {
  return content.split("\n").flatMap((text, index) => {
    if (text.trim() === "") return [];
    let value: Partial<TargetLine> | null;
    try {
      value = JSON.parse(text) as Partial<TargetLine> | null;
    } catch (cause) {
      throw new Error(`Render line ${index + 1} is not JSON`, { cause });
    }
    const complete = value?.customerId && value.caseId && value.lang && value.target;
    if (!complete || !("error" in (value as object) || "output" in (value as object))) {
      throw new Error(`Render line ${index + 1} is not a render line`);
    }
    return [value as TargetLine];
  });
}
