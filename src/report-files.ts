import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { complaintsFrom } from "./complaints.ts";
import type { Customer } from "./customers.ts";
import { quotedTexts, renderReportEmail, type ReportEmailInput } from "./report-email.ts";
import { hoursFrom, plugsFrom } from "./report-night.ts";
import { checkReportEmail, selfCheckLine } from "./report-self-check.ts";
import { atRunEnd, publicEvents, reportFrom } from "./recount.ts";
import { readRunLog } from "./runlog.ts";

export const LOG_FILE = "night.jsonl";

function inputFrom(logPath: string, customers: Customer[]): ReportEmailInput {
  const contents = readRunLog(logPath);
  const hostile = customers.filter(({ kind }) => kind === "hostile");
  const hostileIds = new Set(hostile.map(({ id }) => id));
  // As report.md and the recount: up to the run-end, and without hostile customers.
  const { events, data, details } = reportFrom(atRunEnd(contents), hostileIds);
  return {
    runId: contents.events.at(-1)?.runId ?? "not recorded",
    data,
    details,
    complaints: complaintsFrom(details, events, customers),
    // The recount looks for restarts in the whole log.
    plugs: plugsFrom(publicEvents(contents.events, hostileIds)),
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
