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

function checkOf(name: string, events: LoggedEvent[], report: string | null = null, minHours = 0) {
  const { checks } = recountRun({ events, skippedLines: [] }, report, minHours);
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
  assert.equal(check.detail, "0 of 1 merges have no passed gate before them");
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
  assert.match(check.detail, /^(\d+) of \1 report lines match$/);
});

test("report-matches-log fails a changed number and quotes the first missing line", () => {
  const given = nightReport.replace("- Fixes merged: 1\n", "- Fixes merged: 9\n");
  const check = checkOf("report-matches-log", night, given);
  assert.equal(check.ok, false);
  assert.match(check.detail, /first missing: "- Fixes merged: 1"$/);
});

test("without a report there are four checks and the text says why", () => {
  const recount = recountRun({ events: night, skippedLines: [] }, null, 0);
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
  const recount = recountRun({ events, skippedLines: [] }, null, 0);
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
  const recount = recountRun({ events, skippedLines: [] }, null, 0);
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
  const recount = recountRun({ events, skippedLines: [] }, null, 0);
  assert.deepEqual(recount.customers, [
    { customerId: "hindi", cases: 2, casesWithFindings: 1 },
    { customerId: "emoji", cases: 1, casesWithFindings: 0 },
  ]);
  assert.match(renderRecount(recount), /hindi: 1 of 2 .*\nCustomer emoji: 0 of 1 /);
});

test("a cut last line does not stop the recount and is counted", () => {
  const path = join(dir, "night.jsonl");
  const line = JSON.stringify({ ts: "2026-12-22T01:00:00.000Z", runId: "night", seq: 1, kind: "run-start", data: {} });
  writeFileSync(path, `${line}\n{"ts":"2026-`);
  const recount = recountRun(readRunLog(path), null, 0);
  assert.equal(recount.events, 1);
  assert.match(renderRecount(recount), /^Unreadable log lines: 1 \(log lines 2\)$/m);
});

test("the text names the time zone and ends with the verdict", () => {
  const passing = renderRecount(recountRun({ events: night, skippedLines: [] }, nightReport, 0));
  assert.match(passing, /^First event: .*2026.*\d\d:\d\d:\d\d \S+$/m);
  assert.ok(passing.endsWith("\nAll 5 checks passed.\n"));
  const failing = renderRecount(recountRun({ events: night, skippedLines: [] }, null, 6));
  assert.match(failing, /^Check span: .* \(log lines 1, 4\): FAILED$/m);
  assert.ok(failing.endsWith("\n1 of 4 checks failed.\n"));
});

test("an empty log is recounted without a crash", () => {
  const text = renderRecount(recountRun({ events: [], skippedLines: [] }, null, 0));
  assert.match(text, /^Run: not recorded$/m);
  assert.match(text, /^First event: not recorded$/m);
  assert.match(text, /^Longest silence: none$/m);
});
