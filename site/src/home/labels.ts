// How data values read on the page.
import type { CheckedCustomer, CheckedFinding } from "../lib/render-check.ts";

const NUMBERS = new Intl.NumberFormat("en-US");
const LANGUAGES = new Intl.DisplayNames(["en"], { type: "language" });

export function formatCount(value: number): string {
  return NUMBERS.format(value);
}

/** "document-invite.first-send" reads "Document invite, first send". */
export function emailName(id: string): string {
  const words = id
    .split(".")
    .map((part) => part.split("-").join(" "))
    .join(", ")
    .replace(/\b2fa\b/g, "2FA");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function customerLabel(customer: CheckedCustomer | undefined): string {
  if (!customer) return "Unknown customer";
  if (customer.name === null) return "Name not set";
  return customer.name === "" ? "No name" : customer.name;
}

export function languageLabel(code: string | undefined): string {
  if (!code) return "Unknown language";
  try {
    return LANGUAGES.of(code) ?? code;
  } catch {
    // Not a language tag, so show what the data says.
    return code;
  }
}

const PLAIN: Record<string, (evidence: string) => string> = {
  "empty-slot": () => "An empty value left a hole in the text.",
  "sample-default-leak": (evidence) => `Sample text from the template is showing: ${evidence}`,
  "raw-placeholder": (evidence) => `A code name is shown instead of a value: ${evidence}`,
  "value-missing": (evidence) => `A value is missing: ${evidence}`,
  "value-cut": (evidence) => `A value was cut short: ${evidence}`,
  "value-cut-mid-character": (evidence) => `A value was cut in the middle of a character: ${evidence}`,
  "render-error": () => "The template failed to render.",
};

/** One sentence per different defect. */
export function findingSentences(findings: CheckedFinding[]): string[] {
  const sentences = findings.map(
    ({ rule, evidence }) => PLAIN[rule]?.(evidence) ?? `Failed the check: ${rule}`,
  );
  return [...new Set(sentences)];
}
