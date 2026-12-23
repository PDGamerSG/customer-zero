import type { Customer } from "./customers.ts";
import { runEchoCheck } from "./echo/check.ts";
import { markerFor } from "./echo/window.ts";
import { escapeHtml, type ReportEmail } from "./report-email.ts";

const READER_FIELD = "readerName";
/** The words the checker takes for code, which it flags even inside a supplied value. */
const RAW_WORDS = /\bundefined\b|\[object Object\]|\bNaN\b|\bInvalid Date\b/g;

export type SelfCheck = { checked: number; whole: number; failed: string[] };

type Render = (name: string | null) => ReportEmail;

/** Hides those words inside quotes only, so that one in our own text is still found. */
function maskQuotes(email: ReportEmail, quotes: readonly string[]): ReportEmail {
  // Longest first: a short quote may be part of a long one.
  const ordered = [...quotes].sort((first, second) => second.length - first.length);
  return ordered.reduce((masked, quote) => {
    const clean = quote.replace(RAW_WORDS, "…");
    if (clean === quote) return masked;
    return {
      subject: masked.subject.replaceAll(quote, () => clean),
      text: masked.text.replaceAll(quote, () => clean),
      html: masked.html.replaceAll(escapeHtml(quote), () => escapeHtml(clean)),
    };
  }, email);
}

/**
 * Checks the report as we check the target's emails, once for each awkward reader. `quotes` are
 * texts from outside, such as quotes of broken emails: their holes and placeholders are meant.
 */
export function checkReportEmail(
  render: Render,
  customers: Customer[],
  quotes: readonly string[] = [],
): SelfCheck {
  const supplied = Object.fromEntries(quotes.map((quote, index) => [`quote${index}`, quote]));
  const markerOutput = maskQuotes(render(markerFor(READER_FIELD)), quotes);
  const readers = customers.filter(({ kind }) => kind === "awkward");
  const failed = readers.filter(({ id, name }) => {
    const findings = runEchoCheck({
      templateId: "morning-report",
      customerId: id,
      values: { ...supplied, [READER_FIELD]: name },
      markerOutput,
      output: maskQuotes(render(name), quotes),
      sampleDefaults: [],
    });
    return findings.length > 0;
  });
  return {
    checked: readers.length,
    whole: readers.length - failed.length,
    failed: failed.map(({ id }) => id),
  };
}

export function selfCheckLine({ checked, whole, failed }: SelfCheck): string {
  const readers = checked === 1 ? "reader" : "readers";
  const line =
    `This report is an email too. We rendered it for ${checked} awkward ${readers} ` +
    `before sending it: ${whole} of ${checked} came out whole.`;
  return failed.length === 0 ? line : `${line} It did not for: ${failed.join(", ")}.`;
}
