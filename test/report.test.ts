import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReportData, buildReportDetails, renderReportMarkdown } from "../src/report.ts";
import type { EventDataMap, EventKind, LoggedEvent } from "../src/runlog.ts";

const none = { clean: 0, fixed: 0, parked: 0, rejected: 0 };
const hindi = { templateId: "welcome", customerId: "hindi" };
const tamil = { templateId: "welcome", customerId: "tamil" };
const emoji = { templateId: "invite", customerId: "emoji" };

/** An event at the given second of the night. */
function at<K extends EventKind>(
  line: number,
  second: number,
  kind: K,
  data: EventDataMap[K],
): LoggedEvent {
  const ts = new Date(Date.UTC(2026, 11, 22, 1, 0, second)).toISOString();
  return { ts, runId: "r", seq: line, line, kind, data } as LoggedEvent;
}

const report = (events: LoggedEvent[], skipped: number[] = [], ledger = none) =>
  renderReportMarkdown(buildReportData(events, ledger), buildReportDetails(events, skipped));

test("renders a night with fixes, failures and parked pairs exactly", () => {
  const finding = { ...hindi, rule: "value-cut", field: "name", where: "text" };
  const events = [
    at(1, 0, "run-start", {}),
    at(2, 10, "pair-rendered", hindi),
    at(3, 20, "pair-rendered", tamil),
    at(4, 30, "pair-rendered", emoji),
    at(5, 40, "pair-clean", emoji),
    at(6, 50, "finding", finding),
    at(7, 60, "finding", { ...tamil, rule: "empty-slot" }),
    at(8, 70, "fix-start", hindi),
    at(9, 80, "fix-result", { ...hindi, ok: false, cost_usd: 0.5, error: "tests\nfailed" }),
    at(10, 90, "fix-result", {
      ...hindi,
      ok: true,
      cost_usd: 0.25,
      before: "Hi हरी | <b>",
      after: "Hi\r\nहरीश \\ कुमार",
    }),
    at(11, 100, "gate-result", { ...hindi, passed: false, commitSha: "aaa", detail: "coverage" }),
    at(12, 110, "gate-result", { ...hindi, passed: true, commitSha: "bbb" }),
    at(13, 120, "pr-opened", { ...hindi, prUrl: "pr/1" }),
    at(14, 130, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    at(15, 140, "fix-result", { ...tamil, ok: false }),
    at(16, 150, "parked", { ...tamil, reason: "needs a | person" }),
    at(17, 160, "run-end", {}),
  ];
  const ledger = { clean: 1, fixed: 1, parked: 1, rejected: 0 };

  assert.equal(
    report(events, [], ledger),
    `# Morning report

- Pairs rendered: 3, clean: 1, findings: 2.
- Fixes merged: 1, 1 thing needs you.
- Failed fixes: 2, gate rejections: 1, restarts: 0, spent: $0.7500 (fix results with no cost recorded: 1).

## Fixed and merged

| Template | Customer | Before | After | Pull request | Gate and commit |
| --- | --- | --- | --- | --- | --- |
| welcome | hindi | Hi हरी \\| &lt;b> | Hi<br>हरीश \\\\ कुमार | pr/1 | passed bbb |

## Needs you

| Count | Customer | Reason | Templates |
| --- | --- | --- | --- |
| 1 | tamil | needs a \\| person | welcome |

## Found nothing

Clean pairs: 1

## What went wrong tonight

| Log line | What | Detail |
| --- | --- | --- |
| 9 | Failed fix | welcome / hindi: tests<br>failed |
| 11 | Gate rejection | welcome / hindi at aaa: coverage |
| 15 | Failed fix | welcome / tamil: not recorded |

## Numbers

- Templates: 2
- Customers: 3
- Pairs rendered: 3
- Clean: 1
- Findings: 2
  - empty-slot: 1
  - value-cut: 1
- Fixes merged: 1
- Failed fixes: 2
- Fixes rejected by the gate: 1
- Parked for a person: 1
- Restarts seen: 0
- True working time: 0h 2m 40s
- Money spent: $0.7500 (fix results with no cost recorded: 1)
- Ledger: clean 1, fixed 1, parked 1, rejected 0
`,
  );
});

test("parked rows with the same customer and reason are one row", () => {
  const reason = "the app refuses the name";
  const events = [
    at(1, 0, "parked", { ...hindi, itemId: "one", reason }),
    at(2, 1, "parked", { templateId: "invite", customerId: "hindi", reason }),
    at(3, 2, "parked", { ...hindi, itemId: "two", reason }),
    at(4, 3, "parked", { ...tamil, reason }),
    at(5, 4, "parked", { ...emoji, reason: "unsure" }),
  ];
  const text = report(events);
  assert.match(text, /, 3 things need you\./);
  assert.match(text, /\n\| 3 \| hindi \| the app refuses the name \| invite, welcome \|\n/);
  assert.match(text, /\n\| 1 \| tamil \| the app refuses the name \| welcome \|\n/);
  assert.match(text, /\n\| 1 \| emoji \| unsure \| invite \|\n/);
  assert.match(text, /\n- Parked for a person: 5\n/);
});

test("counts hostile findings by cause", () => {
  const line = (heldCauses: number) =>
    report([at(1, 0, "hostile-checked", { passed: 4, blockedAtInput: 2, heldCauses })]);
  assert.match(line(1), /\n- 6 hostile checks passed, 1 kind of finding held for private review\n/);
  assert.match(line(3), /\n- 6 hostile checks passed, 3 kinds of finding held for private review\n/);
});

test("shows the last hostile check of an old log and the crew's errors", () => {
  const events = [
    at(1, 0, "hostile-checked", { passed: 1, heldForReview: 9 }),
    at(2, 1, "crew-error", { where: "pass", message: "no network" }),
    at(3, 2, "hostile-checked", { passed: 4, heldForReview: 2 }),
  ];
  const text = report(events);
  assert.match(text, /\n- 4 hostile checks passed, 2 held for private review\n/);
  assert.match(text, /\| 2 \| Crew error \| pass: no network \|/);
  assert.equal(report([]).includes("hostile checks"), false);
});

test("what the Judge cost is money spent", () => {
  const verdict = { ...hindi, verdict: "deliberate", file: "a", line: 1, reason: "r", sessionId: null };
  const events = [at(1, 0, "verdict", { ...verdict, cost_usd: 0.125 }), at(2, 1, "verdict", verdict)];
  const data = buildReportData(events, none);
  assert.equal(data.costUsd, 0.125);
  assert.equal(data.fixResultsWithoutCost, 0);
});

test("a night with no findings prints its zeros", () => {
  const events = [at(1, 0, "pair-rendered", hindi), at(2, 1, "pair-clean", hindi)];
  const markdown = report(events);
  assert.match(markdown, /Pairs rendered: 1, clean: 1, findings: 0\./);
  assert.match(markdown, /Fixes merged: 0, 0 things need you\./);
  assert.match(markdown, /spent: \$0\.0000 \(fix results with no cost recorded: 0\)/);
  assert.equal(markdown.split("None (0).").length - 1, 3);
});

test("a restart is counted, repeats count once and pauses are not work", () => {
  const events = [
    at(1, 0, "pair-rendered", hindi),
    at(2, 10, "finding", { ...hindi, rule: "value-cut" }),
    // Killed here, and resumed ten minutes later.
    at(4, 610, "run-resume", {}),
    at(5, 620, "pair-rendered", hindi),
    at(6, 630, "finding", { ...hindi, rule: "value-cut" }),
    at(7, 930, "run-end", {}),
  ];
  const data = buildReportData(events, none);
  assert.equal(data.restarts, 1);
  assert.equal(data.pairsRendered, 1);
  assert.deepEqual(data.findingsByRule, { "value-cut": 1 });
  assert.equal(data.workingMs, 30_000);
  assert.deepEqual(
    buildReportDetails(events, [3]).wrong.map(({ line, what }) => [line, what]),
    [
      [3, "Unreadable log line"],
      [4, "Restart"],
    ],
  );
});

test("says what was not recorded and shows a failed gate on a merged fix", () => {
  const merged = [
    at(1, 0, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    at(2, 1, "gate-result", { ...tamil, passed: false, commitSha: "ccc" }),
    at(3, 2, "pr-merged", { ...tamil, prUrl: "pr/2" }),
  ];
  const { fixed, wrong } = buildReportDetails(merged);
  assert.deepEqual(
    fixed.map(({ before, after, gate }) => [before, after, gate]),
    [
      ["not recorded", "not recorded", "not recorded"],
      ["not recorded", "not recorded", "failed ccc"],
    ],
  );
  assert.equal(wrong[0]?.detail, "welcome / tamil at ccc: not recorded");
});

test("two pull requests for one pair are two fixes, each with its own text and gate", () => {
  const first = { ...hindi, ok: true, before: "one", after: "1" };
  const second = { ...hindi, ok: true, before: "two", after: "2" };
  const events = [
    at(1, 0, "fix-result", first),
    at(2, 1, "gate-result", { ...hindi, passed: true, commitSha: "aaa" }),
    at(3, 2, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    at(4, 3, "fix-result", second),
    at(5, 4, "gate-result", { ...hindi, passed: true, commitSha: "bbb" }),
    // The first merge logged again after a restart.
    at(6, 5, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    at(7, 6, "pr-merged", { ...hindi, prUrl: "pr/2" }),
  ];
  assert.equal(buildReportData(events, none).fixesMerged, 2);
  assert.deepEqual(
    buildReportDetails(events).fixed.map(({ prUrl, before, after, gate }) => [
      prUrl,
      before,
      after,
      gate,
    ]),
    [
      ["pr/1", "one", "1", "passed aaa"],
      ["pr/2", "two", "2", "passed bbb"],
    ],
  );
});

test("two failed gate results for one item count as two rejections", () => {
  const one = { ...hindi, itemId: "one" };
  const events = [
    at(1, 0, "gate-result", { ...one, passed: false, commitSha: "aaa" }),
    at(2, 1, "gate-result", { ...one, passed: false, commitSha: "bbb" }),
  ];
  assert.equal(buildReportData(events, none).fixesRejectedByGate, 2);
});

test("one failed gate result followed by a merge counts as one rejection", () => {
  const events = [
    at(1, 0, "gate-result", { ...tamil, passed: false, commitSha: "ccc" }),
    at(2, 1, "pr-merged", { ...tamil, prUrl: "pr/2" }),
  ];
  assert.equal(buildReportData(events, none).fixesRejectedByGate, 1);
});

test("a pair parked and then merged no longer needs a person", () => {
  const events = [
    at(1, 0, "parked", { ...hindi, reason: "unsure" }),
    at(2, 1, "pr-merged", { ...hindi, prUrl: "pr/1" }),
  ];
  assert.equal(buildReportData(events, none).parked, 0);
  assert.deepEqual(buildReportDetails(events).needsYou, []);
});

test("items that share a pair are fixed, gated and parked apart", () => {
  const one = { ...hindi, itemId: "one" };
  const two = { ...hindi, itemId: "two" };
  const events = [
    at(1, 0, "pair-rendered", one),
    at(2, 1, "pair-rendered", two),
    at(3, 2, "parked", { ...two, reason: "unsure" }),
    at(4, 3, "fix-result", { ...one, ok: true, before: "a", after: "b" }),
    at(5, 4, "gate-result", { ...one, passed: true, commitSha: "aaa" }),
    at(6, 5, "gate-result", { ...two, passed: false, commitSha: "bbb" }),
    at(7, 6, "pr-merged", { ...one, prUrl: "pr/1" }),
  ];
  const data = buildReportData(events, none);
  assert.equal(data.pairsRendered, 1);
  assert.equal(data.parked, 1);
  const { fixed, needsYou } = buildReportDetails(events);
  assert.deepEqual(fixed.map(({ before, gate }) => [before, gate]), [["a", "passed aaa"]]);
  assert.deepEqual(needsYou, [{ ...two, reason: "unsure" }]);
});

test("a skipped gate is shown as not checked and is not a rejection", () => {
  const events = [
    at(1, 0, "gate-result", { ...hindi, passed: false, skipped: true, commitSha: "ddd" }),
    at(2, 1, "pr-merged", { ...hindi, prUrl: "pr/1" }),
  ];
  assert.equal(buildReportData(events, none).fixesRejectedByGate, 0);
  const { fixed, wrong } = buildReportDetails(events);
  assert.equal(fixed[0]?.gate, "not checked ddd");
  assert.deepEqual(wrong, []);
});

test("a pair merged and then parked still needs a person", () => {
  const parked = { ...hindi, reason: "came back" };
  const events = [
    at(1, 0, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    at(2, 1, "parked", parked),
    at(3, 2, "pr-merged", { ...tamil, prUrl: "pr/2" }),
  ];
  assert.equal(buildReportData(events, none).parked, 1);
  assert.deepEqual(buildReportDetails(events).needsYou, [parked]);
});
