import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { recountRun, renderRecount } from "../src/recount.ts";
import { buildReportData, buildReportDetails, renderReportMarkdown } from "../src/report.ts";
import { readRunLog, type EventDataMap, type EventKind, type LoggedEvent } from "../src/runlog.ts";

const dir = mkdtempSync(join(tmpdir(), "recount-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const hindi = { templateId: "welcome", customerId: "hindi", itemId: "one" };
const tamil = { templateId: "welcome", customerId: "tamil", itemId: "two" };

/** An event at the given second of the night. */
function at<K extends EventKind>(line: number, second: number, kind: K, data: EventDataMap[K]): LoggedEvent {
  const ts = new Date(Date.UTC(2026, 11, 22, 1, 0, second)).toISOString();
  return { ts, runId: "night", seq: line, line, kind, data } as LoggedEvent;
}

const step = (stepId: string, epochId = "e1", itemId = "one") => ({ itemId, stepId, epochId });
const passed = { ...hindi, passed: true, commitSha: "aaa" };

function recountOf(events: LoggedEvent[], report: string | null = null, minHours = 0, hostile: string[] = []) {
  return recountRun({ events, skippedLines: [] }, report, minHours, hostile);
}

/** An event of a kind that EventKind does not list yet. */
function unlisted(line: number, second: number, kind: string, data: Record<string, unknown>): LoggedEvent {
  return { ...at(line, second, "run-start", data), kind } as unknown as LoggedEvent;
}

function checkOf(name: string, events: LoggedEvent[], report: string | null = null, minHours = 0) {
  const { checks } = recountOf(events, report, minHours);
  const check = checks.find((each) => each.name === name);
  assert.ok(check, name);
  return check;
}

test("span passes a long enough night and names the ends of a short one", () => {
  const events = [at(1, 0, "run-start", {}), at(4, 6 * 3600 + 19, "run-end", {})];
  assert.deepEqual(checkOf("span", events, null, 6), {
    name: "span",
    ok: true,
    detail: "6h 0m 19s of at least 6h 0m 0s",
    lines: [],
  });
  const short = checkOf("span", events, null, 7);
  assert.equal(short.ok, false);
  assert.deepEqual(short.lines, [1, 4]);
  assert.equal(checkOf("span", [], null, 6).ok, false);
});

test("no-step-twice allows a rerun of a cut step, in another epoch too", () => {
  const events = [
    at(1, 0, "step-start", step("fix")),
    at(2, 1, "step-start", step("fix")),
    at(3, 2, "step-done", step("fix")),
    at(4, 3, "step-start", step("fix", "e2")),
    at(5, 4, "step-done", step("fix", "e2")),
    at(6, 5, "step-done", step("fix", "e1", "two")),
  ];
  const check = checkOf("no-step-twice", events);
  assert.equal(check.ok, true);
  assert.equal(check.detail, "0 of 6 step events repeat a finished step");
});

test("no-step-twice names a second finish and a start after the finish", () => {
  const events = [
    at(1, 0, "step-start", step("fix")),
    at(2, 1, "step-done", step("fix")),
    at(3, 2, "step-done", step("fix")),
    at(7, 3, "step-start", step("fix")),
  ];
  const check = checkOf("no-step-twice", events);
  assert.equal(check.ok, false);
  assert.deepEqual(check.lines, [3, 7]);
});

test("one-pull-request-per-item allows the same URL again", () => {
  const events = [
    at(1, 0, "pr-opened", { ...hindi, prUrl: "pr/1" }),
    at(2, 1, "pr-opened", { ...hindi, prUrl: "pr/1" }),
    at(3, 2, "pr-opened", { ...tamil, prUrl: "pr/2" }),
  ];
  assert.equal(checkOf("one-pull-request-per-item", events).ok, true);
});

test("one-pull-request-per-item names a second URL", () => {
  const events = [
    at(1, 0, "pr-opened", { ...hindi, prUrl: "pr/1" }),
    at(5, 1, "pr-opened", { ...hindi, prUrl: "pr/2" }),
  ];
  const check = checkOf("one-pull-request-per-item", events);
  assert.equal(check.ok, false);
  assert.deepEqual(check.lines, [5]);
});

test("gate-before-merge passes a merge whose last gate passed", () => {
  const events = [
    at(1, 0, "gate-result", { ...passed, passed: false }),
    at(2, 1, "gate-result", passed),
    at(3, 2, "pr-merged", { ...hindi, prUrl: "pr/1" }),
  ];
  const check = checkOf("gate-before-merge", events);
  assert.equal(check.ok, true);
  assert.equal(check.detail, "0 of 1 merge has no passed gate before it");
});

test("gate-before-merge names merges after a failed, skipped, missing or other item's gate", () => {
  const merge = { ...hindi, prUrl: "pr/1" };
  const events = [
    at(1, 0, "pr-merged", merge),
    at(2, 1, "gate-result", passed),
    at(3, 2, "gate-result", { ...passed, passed: false }),
    at(4, 3, "pr-merged", merge),
    at(5, 4, "gate-result", { ...passed, skipped: true }),
    at(6, 5, "pr-merged", merge),
    at(7, 6, "gate-result", passed),
    at(8, 7, "pr-merged", { ...tamil, prUrl: "pr/2" }),
  ];
  assert.deepEqual(checkOf("gate-before-merge", events).lines, [1, 4, 6, 8]);
});

test("a check with nothing to look at is ok and says so", () => {
  const events = [at(1, 0, "run-start", {})];
  for (const name of ["no-step-twice", "one-pull-request-per-item", "gate-before-merge"]) {
    assert.deepEqual(checkOf(name, events), { name, ok: true, detail: "nothing to check", lines: [] });
  }
});

const night = [
  at(1, 0, "pair-rendered", hindi),
  at(2, 1, "finding", { ...hindi, rule: "value-cut" }),
  at(3, 2, "gate-result", passed),
  at(4, 3, "pr-merged", { ...hindi, prUrl: "pr/1" }),
];
const ledger = { clean: 4, fixed: 3, parked: 2, rejected: 1 };
const nightReport = renderReportMarkdown(buildReportData(night, ledger), buildReportDetails(night));

test("report-matches-log ignores the ledger line, added text and CRLF endings", () => {
  const given = `A note on top.\n${nightReport}`.replaceAll("\n", "\r\n");
  const check = checkOf("report-matches-log", night, given);
  assert.equal(check.ok, true);
  assert.match(check.detail, /^(\d+) of \1 lines rebuilt from the log are in the report; 1 other line in the report$/);
});

test("report-matches-log fails a changed number and quotes the first missing line", () => {
  const given = nightReport.replace("- Fixes merged: 1\n", "- Fixes merged: 9\n");
  const check = checkOf("report-matches-log", night, given);
  assert.equal(check.ok, false);
  assert.match(check.detail, /first missing: "- Fixes merged: 1"$/);
});

test("without a report there are four checks and the text says why", () => {
  const recount = recountOf(night);
  assert.equal(recount.checks.length, 4);
  assert.match(renderRecount(recount), /No report was given/);
});

test("a restart in the middle of fix says what was cut, skipped and run again", () => {
  const events = [
    at(1, 0, "step-start", step("judge")),
    at(2, 1, "step-done", step("judge")),
    at(3, 2, "step-start", step("fix")),
    at(4, 600, "run-resume", {}),
    at(5, 601, "step-skipped-already-done", step("judge")),
    at(6, 602, "step-skipped-already-done", step("prove")),
    at(7, 603, "step-skipped-already-done", step("judge", "e1", "two")),
    at(8, 604, "step-start", step("fix")),
    at(9, 605, "step-done", step("fix")),
    at(10, 606, "run-resume", {}),
    at(11, 607, "step-skipped-already-done", step("fix")),
  ];
  const recount = recountOf(events);
  assert.deepEqual(recount.restarts, [
    { line: 4, at: events[3]?.ts, cutStep: "fix", skipped: ["judge", "prove"], ranAgain: true },
    { line: 10, at: events[9]?.ts, cutStep: null, skipped: ["fix"], ranAgain: false },
  ]);
  assert.deepEqual(recount.longestSilence, { ms: 598_000, line: 4 });
  assert.equal(recount.workingMs, 9_000);
  const text = renderRecount(recount);
  assert.match(text, /\(log line 4\): cut step fix, which ran again; skipped as already done: judge, prove\./);
  assert.match(text, /\(log line 10\): no step was cut; skipped as already done: fix\./);
});

test("a cut step that never starts again is said to have not run again", () => {
  const events = [at(1, 0, "step-start", step("gate")), at(2, 1, "run-resume", {})];
  const recount = recountOf(events);
  assert.equal(recount.restarts[0]?.ranAgain, false);
  assert.match(renderRecount(recount), /cut step gate, which did not run again; skipped as already done: none\./);
});

test("customers with findings come first, and a pair rendered again counts once", () => {
  const emoji = { templateId: "welcome", customerId: "emoji" };
  const events = [
    at(1, 0, "pair-rendered", emoji),
    at(2, 1, "pair-rendered", hindi),
    at(3, 2, "finding", { ...hindi, rule: "value-cut" }),
    at(4, 3, "finding", { ...hindi, rule: "empty-slot" }),
    at(5, 4, "run-resume", {}),
    at(6, 5, "pair-rendered", hindi),
    at(7, 6, "pair-rendered", { ...hindi, templateId: "invite" }),
  ];
  const recount = recountOf(events);
  assert.deepEqual(recount.customers, [
    { customerId: "hindi", cases: 2, casesWithFindings: 1 },
    { customerId: "emoji", cases: 1, casesWithFindings: 0 },
  ]);
  assert.match(renderRecount(recount), /hindi: 1 of 2 .*\nCustomer emoji: 0 of 1 rendered case had/);
});

test("a cut last line does not stop the recount and is counted", () => {
  const path = join(dir, "night.jsonl");
  const line = JSON.stringify({ ts: "2026-12-22T01:00:00.000Z", runId: "night", seq: 1, kind: "run-start", data: {} });
  writeFileSync(path, `${line}\n{"ts":"2026-`);
  const recount = recountRun(readRunLog(path), null, 0, []);
  assert.equal(recount.events, 1);
  assert.match(renderRecount(recount), /^Unreadable log lines: 1 \(log line 2\)$/m);
});

test("the text names the time zone and ends with the verdict", () => {
  const passing = renderRecount(recountOf(night, nightReport));
  assert.match(passing, /^First event: .*2026.*\d\d:\d\d:\d\d \S+$/m);
  assert.ok(passing.endsWith("\nAll 5 checks passed.\n"));
  const failing = renderRecount(recountOf(night, null, 6));
  assert.match(failing, /^Check span: .* \(log lines 1, 4\): FAILED$/m);
  assert.ok(failing.endsWith("\n1 of 4 checks failed.\n"));
});

test("an empty log is recounted without a crash", () => {
  const text = renderRecount(recountOf([]));
  assert.match(text, /^Run: not recorded$/m);
  assert.match(text, /^First event: not recorded$/m);
  assert.match(text, /^Longest silence: none$/m);
});

test("a log that names hostile customers leaves them out of everything shown", () => {
  const listed = { templateId: "welcome", customerId: "villain", itemId: "three" };
  const prefixed = { templateId: "welcome", customerId: "hostile-link", itemId: "four" };
  const events = [
    ...night,
    at(5, 4, "pair-rendered", listed),
    at(6, 5, "finding", { ...listed, rule: "secret-rule" }),
    at(7, 6, "parked", { ...listed, reason: "secret-reason" }),
    at(8, 7, "pair-rendered", prefixed),
    at(9, 8, "fix-result", { ...prefixed, ok: false, error: "secret-error" }),
  ];
  // The report of the public events only, with the working time of the whole night.
  const report = nightReport.replace(/True working time: .*/, "True working time: 0h 0m 8s");
  const recount = recountOf(events, report, 0, ["villain"]);
  assert.deepEqual(recount.customers.map(({ customerId }) => customerId), ["hindi"]);
  assert.equal(recount.checks.at(-1)?.ok, true, recount.checks.at(-1)?.detail);
  // An empty report makes the check quote a rebuilt line.
  for (const given of [null, nightReport, ""]) {
    const shown = recountOf(events, given, 0, ["villain"]);
    assert.doesNotMatch(JSON.stringify(shown) + renderRecount(shown), /villain|hostile-link|secret/);
  }
});

test("the hostile counts come from the last hostile-checked event that has both", () => {
  const events = [
    unlisted(1, 0, "hostile-checked", { passed: 1, heldForReview: 1 }),
    unlisted(2, 1, "hostile-checked", { passed: 1140, heldForReview: 3, detail: "secret" }),
    unlisted(3, 2, "hostile-checked", { passed: "9", heldForReview: 0 }),
  ];
  const recount = recountOf(events);
  assert.deepEqual(recount.hostileChecks, { passed: 1140, heldForReview: 3 });
  assert.match(renderRecount(recount), /^Hostile checks: 1140 passed, 3 held for private review\.$/m);
  const without = recountOf(night);
  assert.equal(without.hostileChecks, null);
  assert.match(renderRecount(without), /^Hostile checks: none in this log\.$/m);
});

test("counts by cause give the report's own sentence", () => {
  const counts = { passed: 1140, blockedAtInput: 2, heldCauses: 3 };
  const events = [
    unlisted(1, 0, "hostile-checked", { passed: 1, heldForReview: 1 }),
    unlisted(2, 1, "hostile-checked", { ...counts, detail: "secret" }),
    unlisted(3, 2, "hostile-checked", { passed: 9, heldCauses: 0 }),
  ];
  const report = renderReportMarkdown(
    buildReportData(events.slice(0, 2), { clean: 0, fixed: 0, parked: 0, rejected: 0 }),
    buildReportDetails(events.slice(0, 2)),
  );
  const sentence = "1142 hostile checks passed, 3 kinds of finding held for private review";
  const recount = recountOf(events);
  assert.deepEqual(recount.hostileChecks, counts);
  assert.ok(report.includes(`\n- ${sentence}\n`));
  assert.ok(renderRecount(recount).includes(`\n${sentence}.\n`));
});

test("two pull requests for one item fail when its first customer changed", () => {
  const events = [
    at(1, 0, "pr-opened", { ...hindi, prUrl: "pr/1" }),
    at(2, 1, "pr-opened", { ...tamil, itemId: "one", prUrl: "pr/2" }),
  ];
  const check = checkOf("one-pull-request-per-item", events);
  assert.deepEqual(check.lines, [2]);
  assert.equal(check.detail, "1 of 2 pr-opened events name a second pull request (1 item)");
});

test("a gate of the same item counts for another first customer, and the pair without an itemId", () => {
  const bare = { templateId: "welcome", customerId: "hindi" };
  const events = [
    at(1, 0, "gate-result", passed),
    at(2, 1, "pr-merged", { ...tamil, itemId: "one", prUrl: "pr/1" }),
    at(3, 2, "gate-result", { ...bare, passed: true, commitSha: "bbb" }),
    at(4, 3, "pr-merged", { ...bare, prUrl: "pr/2" }),
    at(5, 4, "pr-merged", { ...bare, customerId: "tamil", prUrl: "pr/3" }),
  ];
  assert.deepEqual(checkOf("gate-before-merge", events).lines, [5]);
});

test("a step that failed, parked or ended with the run was not cut", () => {
  const enders = [
    unlisted(2, 1, "crew-error", {}),
    at(2, 1, "parked", { ...hindi, reason: "unsure" }),
    at(2, 1, "run-end", {}),
  ];
  for (const ender of enders) {
    const events = [at(1, 0, "step-start", step("fix")), ender, at(3, 2, "run-resume", {})];
    assert.equal(recountOf(events).restarts[0]?.cutStep, null, ender.kind);
  }
});

test("events after run-end are not expected in the report", () => {
  const ended = [...night, at(5, 4, "run-end", {})];
  const report = renderReportMarkdown(buildReportData(ended, ledger), buildReportDetails(ended));
  const events = [
    ...ended,
    unlisted(7, 5, "agent-progress", {}),
    unlisted(8, 6, "crew-error", {}),
  ];
  // Line 6 is unreadable and after the end, so the report does not list it.
  const recount = recountRun({ events, skippedLines: [6] }, report, 0, []);
  assert.equal(recount.checks.at(-1)?.ok, true, recount.checks.at(-1)?.detail);
  assert.equal(recount.eventsAfterEnd, 2);
  assert.equal(recount.workingMs, 4_000);
  assert.equal(recount.events, 7);
  assert.match(renderRecount(recount), /^Events after the end of the run: 2\. The report was written before them\.$/m);
  assert.doesNotMatch(renderRecount(recountOf(ended)), /after the end/);
});

test("an added false line is counted, and so is a repeated true one", () => {
  const given = `${nightReport}- Fixes merged: 40\n- Fixes merged: 1\n| --- | --- |\n\n- Ledger: anything\n`;
  const check = checkOf("report-matches-log", night, given);
  assert.equal(check.ok, true);
  assert.match(check.detail, /; 2 other lines in the report$/);
});
