import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { complaintsFrom } from "./complaints.ts";
import type { Customer } from "./customers.ts";
import { quotedTexts, renderReportEmail, type ReportEmailInput } from "./report-email.ts";
import { hoursFrom, plugsFrom } from "./report-night.ts";
import { checkReportEmail, selfCheckLine } from "./report-self-check.ts";
import { buildReportData, buildReportDetails } from "./report.ts";
import { readRunLog } from "./runlog.ts";

export const LOG_FILE = "night.jsonl";
/** The email is built from the log alone, so the ledger is not read. */
const NO_LEDGER = { clean: 0, fixed: 0, parked: 0, rejected: 0 };

function inputFrom(logPath: string, customers: Customer[]): ReportEmailInput {
  const { events, skippedLines } = readRunLog(logPath);
  const details = buildReportDetails(events, skippedLines);
  return {
    runId: events.at(-1)?.runId ?? "not recorded",
    data: buildReportData(events, NO_LEDGER),
    details,
    complaints: complaintsFrom(details, events, customers),
    plugs: plugsFrom(events),
    hours: hoursFrom(events),
  };
}

/** Builds the morning email from the run folder's log, checks it, and saves it there. */
export function writeReportEmail(runDir: string, customers: Customer[]): { html: string; text: string } {
  const input = inputFrom(join(runDir, LOG_FILE), customers);
  const render = (name: string | null) => renderReportEmail(input, name, null);
  const result = checkReportEmail(render, customers, quotedTexts(input));
  // No reader is named in the log, so the saved report greets none.
  const email = renderReportEmail(input, null, selfCheckLine(result));
  const paths = { html: join(runDir, "report.html"), text: join(runDir, "report.txt") };
  writeFileSync(paths.html, email.html);
  writeFileSync(paths.text, email.text);
  return paths;
}
