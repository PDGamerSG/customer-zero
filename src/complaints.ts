import type { Customer } from "./customers.ts";
import type { FixRow, ReportDetails } from "./report.ts";
import type { LoggedEvent } from "./runlog.ts";

/** What report.ts puts where a fix left no quote. */
const NOT_RECORDED = "not recorded";

export type Complaint = FixRow & {
  /** Who complains, told by what is odd about them. */
  customer: string;
  sentence: string;
};

const ENDINGS = new Map([
  ["empty-slot", "There is a hole where I should be."],
  ["sample-default-leak", "I do not know that person."],
  ["raw-placeholder", "I am not a variable."],
  ["value-cut", "You stopped halfway."],
  ["value-cut-mid-character", "You stopped halfway."],
]);
const OTHER_ENDING = "That is not right.";

const DESCRIPTIONS = new Map([
  ["no-name", "A customer with no name"],
  ["missing-name", "A customer with no name"],
  ["one-name", "A customer with one name"],
  ["long-name", "A customer with a 60-letter name"],
  ["hindi", "A customer with a Hindi name"],
  ["tamil", "A customer with a Tamil name"],
  ["emoji", "A customer with a rocket in the name"],
  ["ordinary", "An ordinary customer"],
]);
const OTHER_DESCRIPTION = "A customer";

function pairKey(templateId: string, customerId: string): string {
  return JSON.stringify([templateId, customerId]);
}

/** The rule of the first finding logged for each template and customer. */
function rulesByPair(events: LoggedEvent[]): Map<string, string> {
  const rules = new Map<string, string>();
  for (const event of events) {
    if (event.kind !== "finding") continue;
    const key = pairKey(event.data.templateId, event.data.customerId);
    if (!rules.has(key)) rules.set(key, event.data.rule);
  }
  return rules;
}

/** A quote is never made up: without one, the sentence says so. */
function sentenceFor(rule: string, before: string): string {
  const ending = ENDINGS.get(rule) ?? OTHER_ENDING;
  if (before === NOT_RECORDED) return `You wrote to me, but your words were not recorded. ${ending}`;
  return `You wrote to me: "${before}" ${ending}`;
}

/** One complaint for each merged fix, in log order. */
export function complaintsFrom(
  details: ReportDetails,
  events: LoggedEvent[],
  customers: Customer[],
): Complaint[] {
  const rules = rulesByPair(events);
  const known = new Set(customers.map(({ id }) => id));
  return details.fixed.map((fix) => {
    const rule = rules.get(pairKey(fix.templateId, fix.customerId)) ?? "";
    const described = known.has(fix.customerId) ? DESCRIPTIONS.get(fix.customerId) : undefined;
    return { ...fix, customer: described ?? OTHER_DESCRIPTION, sentence: sentenceFor(rule, fix.before) };
  });
}
