import {
  buildReportData,
  buildReportDetails,
  formatDuration,
  itemKey,
  ofKind,
  renderReportMarkdown,
} from "./report.ts";
import type { LoggedEvent, RunLogContents } from "./runlog.ts";

export type Check = { name: string; ok: boolean; detail: string; lines: number[] };
export type Restart = {
  line: number;
  at: string;
  cutStep: string | null;
  skipped: string[];
  ranAgain: boolean;
};
export type CustomerCount = { customerId: string; cases: number; casesWithFindings: number };
export type Recount = {
  runId: string;
  events: number;
  /** The log lines that could not be read. */
  unreadableLines: number[];
  startedAt: string;
  endedAt: string;
  spanMs: number;
  workingMs: number;
  longestSilence: { ms: number; line: number } | null;
  restarts: Restart[];
  customers: CustomerCount[];
  checks: Check[];
};

type StepEvent = Extract<LoggedEvent, { kind: "step-start" | "step-done" }>;

const HOUR_MS = 60 * 60 * 1000;
const NOTHING = "nothing to check";
/** The ledger is not in the log, so this line of a report cannot be rebuilt. */
const LEDGER_LINE = "- Ledger:";
const NO_LEDGER = { clean: 0, fixed: 0, parked: 0, rejected: 0 };

function spanBetween(first: LoggedEvent | undefined, last: LoggedEvent | undefined): number {
  return first && last ? Date.parse(last.ts) - Date.parse(first.ts) : 0;
}

/** A check whose violations are log lines, out of `total` things looked at. */
function counted(name: string, lines: number[], total: number, what: string): Check {
  const detail = total === 0 ? NOTHING : `${lines.length} of ${total} ${what}`;
  return { name, ok: lines.length === 0, detail, lines };
}

/** A log with no events spans nothing, so it fails unless no time is asked for. */
function spanCheck(events: LoggedEvent[], minHours: number): Check {
  const first = events[0];
  const last = events.at(-1);
  const spanMs = spanBetween(first, last);
  const ok = spanMs >= minHours * HOUR_MS;
  const detail = `${formatDuration(spanMs)} of at least ${formatDuration(minHours * HOUR_MS)}`;
  const lines = ok || !first || !last ? [] : [first.line, last.line];
  return { name: "span", ok, detail, lines };
}

/** One step of one item in one epoch. */
function stepKey({ data }: StepEvent): string {
  return JSON.stringify([data["itemId"], data["epochId"], data["stepId"]]);
}

function isStep(event: LoggedEvent): event is StepEvent {
  return event.kind === "step-start" || event.kind === "step-done";
}

function noStepTwice(events: LoggedEvent[]): Check {
  const steps = events.filter(isStep);
  const done = new Set<string>();
  const lines: number[] = [];
  for (const step of steps) {
    const key = stepKey(step);
    if (done.has(key)) lines.push(step.line);
    if (step.kind === "step-done") done.add(key);
  }
  return counted("no-step-twice", lines, steps.length, "step events repeat a finished step");
}

function onePullRequestPerItem(events: LoggedEvent[]): Check {
  const urls = new Map<string, string>();
  const lines: number[] = [];
  const opened = ofKind(events, "pr-opened");
  for (const { data, line } of opened) {
    const key = itemKey(data);
    const first = urls.get(key);
    if (first === undefined) urls.set(key, data.prUrl);
    else if (first !== data.prUrl) lines.push(line);
  }
  const what = `pr-opened events name a second pull request (${urls.size} items)`;
  return counted("one-pull-request-per-item", lines, opened.length, what);
}

function gateBeforeMerge(events: LoggedEvent[]): Check {
  const gates = ofKind(events, "gate-result");
  const merges = ofKind(events, "pr-merged");
  const ungated = merges.filter(({ data, line }) => {
    const key = itemKey(data);
    const gate = gates.findLast((event) => event.line < line && itemKey(event.data) === key)?.data;
    return !gate?.passed || gate.skipped === true;
  });
  const lines = ungated.map(({ line }) => line);
  return counted("gate-before-merge", lines, merges.length, "merges have no passed gate before them");
}

/** The lines of the report that the log alone can give, without the blank ones. */
function claimsOf({ events, skippedLines }: RunLogContents): string[] {
  const data = buildReportData(events, NO_LEDGER);
  const rebuilt = renderReportMarkdown(data, buildReportDetails(events, skippedLines));
  return rebuilt.split("\n").filter((line) => line !== "" && !line.startsWith(LEDGER_LINE));
}

function reportMatchesLog(contents: RunLogContents, report: string): Check {
  const given = new Set(report.split(/\r?\n/));
  const claims = claimsOf(contents);
  const missing = claims.filter((claim) => !given.has(claim));
  const matched = `${claims.length - missing.length} of ${claims.length} report lines match`;
  const [first] = missing;
  const detail = first === undefined ? matched : `${matched}, first missing: "${first}"`;
  return { name: "report-matches-log", ok: first === undefined, detail, lines: [] };
}

function longestSilence(events: LoggedEvent[]): Recount["longestSilence"] {
  let longest: Recount["longestSilence"] = null;
  for (const [index, event] of events.entries()) {
    if (index === 0) continue;
    const ms = spanBetween(events[index - 1], event);
    if (!longest || ms > longest.ms) longest = { ms, line: event.line };
  }
  return longest;
}

/** The events up to the next restart, or all of them. */
function untilRestart(events: LoggedEvent[]): LoggedEvent[] {
  const next = events.findIndex(({ kind }) => kind === "run-resume");
  return next < 0 ? events : events.slice(0, next);
}

/** The last step started, if it never finished. The crew runs one step at a time. */
function cutStart(events: LoggedEvent[]): StepEvent | null {
  const start = ofKind(events, "step-start").at(-1);
  if (!start) return null;
  const key = stepKey(start);
  const finished = ofKind(events, "step-done").some(
    (done) => done.line > start.line && stepKey(done) === key,
  );
  return finished ? null : start;
}

function restartOf(events: LoggedEvent[], index: number, resume: LoggedEvent): Restart {
  const before = events.slice(0, index);
  const previous = before.findLastIndex(({ kind }) => kind === "run-resume");
  const cut = cutStart(before.slice(previous + 1));
  const after = events.slice(index + 1);
  const skipped = ofKind(untilRestart(after), "step-skipped-already-done")
    .filter(({ data }) => !cut || data["itemId"] === cut.data["itemId"])
    .map(({ data }) => String(data["stepId"]));
  const ranAgain =
    cut !== null && ofKind(after, "step-start").some((start) => stepKey(start) === stepKey(cut));
  return {
    line: resume.line,
    at: resume.ts,
    cutStep: cut ? String(cut.data["stepId"]) : null,
    skipped: [...new Set(skipped)],
    ranAgain,
  };
}

function restartsOf(events: LoggedEvent[]): Restart[] {
  return events.flatMap((event, index) =>
    event.kind === "run-resume" ? [restartOf(events, index, event)] : [],
  );
}

/** How many cases each customer was rendered for, and in how many something was found. */
function customersOf(events: LoggedEvent[]): CustomerCount[] {
  const found = new Set(
    ofKind(events, "finding").map(({ data }) => JSON.stringify([data.templateId, data.customerId])),
  );
  const cases = new Map<string, Set<string>>();
  for (const { data } of ofKind(events, "pair-rendered")) {
    const templates = cases.get(data.customerId) ?? new Set<string>();
    cases.set(data.customerId, templates.add(data.templateId));
  }
  const counts = [...cases].map(([customerId, templates]) => ({
    customerId,
    cases: templates.size,
    casesWithFindings: [...templates].filter((id) => found.has(JSON.stringify([id, customerId])))
      .length,
  }));
  return counts.sort(
    (first, second) =>
      second.casesWithFindings - first.casesWithFindings ||
      first.customerId.localeCompare(second.customerId, "en"),
  );
}

export function recountRun(contents: RunLogContents, report: string | null, minHours: number): Recount {
  const { events, skippedLines } = contents;
  const checks = [
    spanCheck(events, minHours),
    noStepTwice(events),
    onePullRequestPerItem(events),
    gateBeforeMerge(events),
  ];
  if (report !== null) checks.push(reportMatchesLog(contents, report));
  return {
    runId: events[0]?.runId ?? "",
    events: events.length,
    unreadableLines: skippedLines,
    startedAt: events[0]?.ts ?? "",
    endedAt: events.at(-1)?.ts ?? "",
    spanMs: spanBetween(events[0], events.at(-1)),
    workingMs: buildReportData(events, NO_LEDGER).workingMs,
    longestSilence: longestSilence(events),
    restarts: restartsOf(events),
    customers: customersOf(events),
    checks,
  };
}

/** A time in the reader's own zone, which is named. */
function localTime(ts: string): string {
  const time = Date.parse(ts);
  if (Number.isNaN(time)) return ts || "not recorded";
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(time);
}

function logLines(lines: number[]): string {
  return lines.length === 0 ? "" : ` (log lines ${lines.join(", ")})`;
}

function silenceText(silence: Recount["longestSilence"]): string {
  if (!silence) return "none";
  return `${formatDuration(silence.ms)}, ending at log line ${silence.line}`;
}

function restartText({ line, at, cutStep, skipped, ranAgain }: Restart): string {
  const again = ranAgain ? "ran again" : "did not run again";
  const cut = cutStep === null ? "no step was cut" : `cut step ${cutStep}, which ${again}`;
  const done = skipped.length === 0 ? "none" : skipped.join(", ");
  return `Restart at ${localTime(at)} (log line ${line}): ${cut}; skipped as already done: ${done}.`;
}

function customerText({ customerId, cases, casesWithFindings }: CustomerCount): string {
  return `Customer ${customerId}: ${casesWithFindings} of ${cases} rendered cases had a finding.`;
}

function checkText({ name, ok, detail, lines }: Check): string {
  return `Check ${name}: ${detail}${logLines(lines)}: ${ok ? "OK" : "FAILED"}`;
}

function verdictText(checks: Check[]): string {
  const failed = checks.filter(({ ok }) => !ok).length;
  if (failed === 0) return `All ${checks.length} checks passed.`;
  return `${failed} of ${checks.length} checks failed.`;
}

export function renderRecount(recount: Recount): string {
  const { unreadableLines, restarts, customers, checks } = recount;
  const compared = checks.some(({ name }) => name === "report-matches-log");
  const lines = [
    `Run: ${recount.runId || "not recorded"}`,
    `Events: ${recount.events}`,
    `Unreadable log lines: ${unreadableLines.length}${logLines(unreadableLines)}`,
    `First event: ${localTime(recount.startedAt)}`,
    `Last event: ${localTime(recount.endedAt)}`,
    `Time from first to last event: ${formatDuration(recount.spanMs)}`,
    `Working time, without pauses of 5 minutes or more: ${formatDuration(recount.workingMs)}`,
    `Longest silence: ${silenceText(recount.longestSilence)}`,
    `Restarts: ${restarts.length}`,
    ...restarts.map(restartText),
    ...customers.map(customerText),
    ...(compared ? [] : ["No report was given, so no report was compared with the log."]),
    ...checks.map(checkText),
    verdictText(checks),
  ];
  return `${lines.join("\n")}\n`;
}
