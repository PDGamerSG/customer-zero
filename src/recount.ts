import {
  buildReportData,
  buildReportDetails,
  formatDuration,
  hostileSentence,
  ofKind,
  plural,
  renderReportMarkdown,
} from "./report.ts";
import type { HostileCheckedData, LoggedEvent, PairData, RunLogContents } from "./runlog.ts";

export type Check = { name: string; ok: boolean; detail: string; lines: number[] };
export type Restart = {
  line: number;
  at: string;
  cutStep: string | null;
  skipped: string[];
  ranAgain: boolean;
};
export type CustomerCount = { customerId: string; cases: number; casesWithFindings: number };
export type HostileChecks = HostileCheckedData;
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
  /** Counts only: what hostile customers found is private. */
  hostileChecks: HostileChecks | null;
  /** Events logged after the last run-end, which the report cannot hold. */
  eventsAfterEnd: number;
  checks: Check[];
};

type StepEvent = Extract<LoggedEvent, { kind: "step-start" | "step-done" }>;

const HOUR_MS = 60 * 60 * 1000;
const NOTHING = "nothing to check";
/** The ledger is not in the log, so this line of a report cannot be rebuilt. */
const LEDGER_LINE = "- Ledger:";
const NO_LEDGER = { clean: 0, fixed: 0, parked: 0, rejected: 0 };
/** After one of these, an unfinished step was not cut by a kill. Some kinds are newer than EventKind. */
const STEP_ENDERS = new Set<string>(["parked", "crew-error", "run-end"]);
const DIVIDER = /^[|\s:-]+$/;

function spanBetween(first: LoggedEvent | undefined, last: LoggedEvent | undefined): number {
  return first && last ? Date.parse(last.ts) - Date.parse(first.ts) : 0;
}

/** A check whose violations are log lines, out of `total` things looked at. */
function counted(name: string, lines: number[], total: number, one: string, many: string): Check {
  const what = plural(total, one, many);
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
  const steps = events.filter((event) => isStep(event));
  const done = new Set<string>();
  const lines: number[] = [];
  for (const step of steps) {
    const key = stepKey(step);
    if (done.has(key)) lines.push(step.line);
    if (step.kind === "step-done") done.add(key);
  }
  const one = "step event repeats a finished step";
  const many = "step events repeat a finished step";
  return counted("no-step-twice", lines, steps.length, one, many);
}

/** The work item an event is about. Its first customer can change between two passes. */
function workItemKey({ itemId, templateId, customerId }: PairData): string {
  return JSON.stringify(itemId === undefined ? [templateId, customerId] : [itemId]);
}

function onePullRequestPerItem(events: LoggedEvent[]): Check {
  const urls = new Map<string, string>();
  const lines: number[] = [];
  const opened = ofKind(events, "pr-opened");
  for (const { data, line } of opened) {
    const key = workItemKey(data);
    const first = urls.get(key);
    if (first === undefined) urls.set(key, data.prUrl);
    else if (first !== data.prUrl) lines.push(line);
  }
  const items = `(${urls.size} ${plural(urls.size, "item", "items")})`;
  const one = `pr-opened event names a second pull request ${items}`;
  const many = `pr-opened events name a second pull request ${items}`;
  return counted("one-pull-request-per-item", lines, opened.length, one, many);
}

function gateBeforeMerge(events: LoggedEvent[]): Check {
  const gates = ofKind(events, "gate-result");
  const merges = ofKind(events, "pr-merged");
  const ungated = merges.filter(({ data, line }) => {
    const key = workItemKey(data);
    const gate = gates.findLast((event) => event.line < line && workItemKey(event.data) === key)?.data;
    return !gate?.passed || gate.skipped === true;
  });
  const lines = ungated.map(({ line }) => line);
  const one = "merge has no passed gate before it";
  const many = "merges have no passed gate before them";
  return counted("gate-before-merge", lines, merges.length, one, many);
}

/** The log as it was when the report was written: up to the last run-end, or all of it. */
export function atRunEnd(contents: RunLogContents): RunLogContents {
  const end = contents.events.findLast(({ kind }) => kind === "run-end");
  if (!end) return contents;
  return {
    events: contents.events.filter(({ line }) => line <= end.line),
    skippedLines: contents.skippedLines.filter((line) => line < end.line),
  };
}

/** Without the events of hostile customers, so that nothing built from these can name one. */
export function publicEvents(events: LoggedEvent[], hostileIds: ReadonlySet<string>): LoggedEvent[] {
  return events.filter(({ data }) => {
    const { customerId } = data as { customerId?: unknown };
    if (typeof customerId !== "string") return true;
    return !hostileIds.has(customerId) && !customerId.startsWith("hostile-");
  });
}

function workingTimeOf(events: LoggedEvent[]): number {
  return buildReportData(events, NO_LEDGER).workingMs;
}

function isContent(line: string): boolean {
  return line.trim() !== "" && !line.startsWith(LEDGER_LINE);
}

/** What the report holds, as far as the log alone can give it. `ended` comes from atRunEnd. */
export function reportFrom(ended: RunLogContents, hostileIds: ReadonlySet<string>) {
  const events = publicEvents(ended.events, hostileIds);
  // Time names no customer, so the working time counts every event, as the report did.
  const data = { ...buildReportData(events, NO_LEDGER), workingMs: workingTimeOf(ended.events) };
  const details = buildReportDetails(events, ended.skippedLines);
  return { events, data, details };
}

/** The lines of the report that the log alone can give, without the blank ones. */
function claimsOf(ended: RunLogContents, hostileIds: ReadonlySet<string>): string[] {
  const { data, details } = reportFrom(ended, hostileIds);
  return renderReportMarkdown(data, details).split("\n").filter((line) => isContent(line));
}

/** How many lines of the report the log cannot vouch for. A rebuilt line vouches for one. */
function unvouched(given: string[], claims: string[]): number {
  const left = new Map<string, number>();
  for (const claim of claims) left.set(claim, (left.get(claim) ?? 0) + 1);
  let others = 0;
  for (const line of given) {
    if (!isContent(line) || DIVIDER.test(line)) continue;
    const count = left.get(line) ?? 0;
    if (count > 0) left.set(line, count - 1);
    else others += 1;
  }
  return others;
}

function reportMatchesLog(claims: string[], report: string): Check {
  const lines = report.split(/\r?\n/);
  const given = new Set(lines);
  const missing = claims.filter((claim) => !given.has(claim));
  const others = unvouched(lines, claims);
  const matched = `${claims.length - missing.length} of ${claims.length} lines rebuilt from the log are in the report`;
  const extra = `${others} other ${plural(others, "line", "lines")} in the report`;
  const [first] = missing;
  const quote = first === undefined ? "" : `, first missing: "${first}"`;
  const detail = `${matched}; ${extra}${quote}`;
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

/** The newest step started, if nothing ended it. The crew does one step at a time, over all items. */
function cutStart(events: LoggedEvent[]): StepEvent | null {
  const start = ofKind(events, "step-start").at(-1);
  if (!start) return null;
  const key = stepKey(start);
  const ended = events.some(
    (event) =>
      event.line > start.line &&
      (STEP_ENDERS.has(event.kind) || (event.kind === "step-done" && stepKey(event) === key)),
  );
  return ended ? null : start;
}

function restartOf(events: LoggedEvent[], index: number, resume: LoggedEvent): Restart {
  const cut = cutStart(events.slice(0, index));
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

export function restartsOf(events: LoggedEvent[]): Restart[] {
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

/** Only the counts, of either shape: whatever else the event says stays private. */
function hostileCountsOf(data: unknown): HostileChecks | null {
  const { passed, blockedAtInput, heldCauses, heldForReview } = data as Record<string, unknown>;
  if (typeof passed !== "number") return null;
  if (typeof blockedAtInput === "number" && typeof heldCauses === "number") {
    return { passed, blockedAtInput, heldCauses };
  }
  return typeof heldForReview === "number" ? { passed, heldForReview } : null;
}

/** The counts of the last hostile-checked event that has them all. */
function hostileChecksOf(events: LoggedEvent[]): HostileChecks | null {
  const counts = events
    .filter(({ kind }) => (kind as string) === "hostile-checked")
    .map(({ data }) => hostileCountsOf(data));
  return counts.findLast((found) => found !== null) ?? null;
}

export function recountRun(
  contents: RunLogContents,
  report: string | null,
  minHours: number,
  hostileCustomerIds: readonly string[],
): Recount {
  const { events, skippedLines } = contents;
  const hostileIds = new Set(hostileCustomerIds);
  const ended = atRunEnd(contents);
  const checks = [
    spanCheck(events, minHours),
    noStepTwice(events),
    onePullRequestPerItem(events),
    gateBeforeMerge(events),
  ];
  if (report !== null) checks.push(reportMatchesLog(claimsOf(ended, hostileIds), report));
  return {
    runId: events[0]?.runId ?? "",
    events: events.length,
    unreadableLines: skippedLines,
    startedAt: events[0]?.ts ?? "",
    endedAt: events.at(-1)?.ts ?? "",
    spanMs: spanBetween(events[0], events.at(-1)),
    workingMs: workingTimeOf(ended.events),
    longestSilence: longestSilence(events),
    restarts: restartsOf(events),
    customers: customersOf(publicEvents(events, hostileIds)),
    hostileChecks: hostileChecksOf(events),
    eventsAfterEnd: events.length - ended.events.length,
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
  const noun = plural(lines.length, "line", "lines");
  return lines.length === 0 ? "" : ` (log ${noun} ${lines.join(", ")})`;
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
  const noun = plural(cases, "case", "cases");
  return `Customer ${customerId}: ${casesWithFindings} of ${cases} rendered ${noun} had a finding.`;
}

function hostileText(checks: HostileChecks | null): string {
  if (!checks) return "Hostile checks: none in this log.";
  if ("heldCauses" in checks) return `${hostileSentence(checks)}.`;
  return `Hostile checks: ${checks.passed} passed, ${checks.heldForReview} held for private review.`;
}

function afterEndText(count: number): string[] {
  if (count === 0) return [];
  const them = plural(count, "it", "them");
  return [`Events after the end of the run: ${count}. The report was written before ${them}.`];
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
    ...restarts.map((restart) => restartText(restart)),
    ...customers.map((customer) => customerText(customer)),
    hostileText(recount.hostileChecks),
    ...afterEndText(recount.eventsAfterEnd),
    ...(compared ? [] : ["No report was given, so no report was compared with the log."]),
    ...checks.map((check) => checkText(check)),
    verdictText(checks),
  ];
  return `${lines.join("\n")}\n`;
}
