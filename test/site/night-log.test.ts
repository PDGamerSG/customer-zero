import assert from "node:assert/strict";
import { test } from "node:test";
import { formatClock, formatDuration, formatMoney } from "../../site/src/lib/format.ts";
import { parseNight } from "../../site/src/lib/night-log.ts";
import { EVENT_KINDS, type EventKind } from "../../src/runlog.ts";

/** A test fixture line, `seconds` after the start of an invented night. */
function fixtureLine(seconds: number, kind: string, data: object = {}): string {
  const ts = new Date(Date.UTC(2026, 0, 1, 18, 30, seconds)).toISOString();
  return JSON.stringify({ ts, runId: "test-fixture-run", seq: seconds, kind, data });
}

const fixtureLog = (...lines: string[]): string => `${lines.join("\n")}\n`;

const pair = { templateId: "test-template", customerId: "test-customer", itemId: "test-item" };
const PR = "https://github.com/test-owner/test-repo/pull/1";

test("an empty file is a night with nothing in it", () => {
  const night = parseNight("");
  assert.equal(night.runId, null);
  assert.equal(night.startedAt, null);
  assert.equal(night.endedAt, null);
  assert.equal(night.spanMs, 0);
  assert.equal(night.totals.pairsRendered, 0);
  assert.deepEqual(night.items, []);
});

test("a killed and resumed run shows the cut line, the silence and the steps not repeated", () => {
  const skipped = { itemId: "test-item", stepId: "judge", epochId: "test-epoch" };
  const night = parseNight(
    fixtureLog(
      fixtureLine(0, "run-start"),
      fixtureLine(10, "verdict", { ...pair, verdict: "defect", file: "a.tsx", line: 4, reason: "hole", cost_usd: 0.25 }),
      '{"ts":"2026-01-01T18:30:11.000Z","runId":"test-fi',
      fixtureLine(700, "run-resume"),
      fixtureLine(701, "step-skipped-already-done", skipped),
      fixtureLine(702, "step-skipped-already-done", skipped),
      fixtureLine(710, "run-end"),
    ),
  );
  assert.deepEqual(night.skippedLines, [3]);
  assert.deepEqual(night.restarts, [{ ts: "2026-01-01T18:41:40.000Z", line: 4, silenceMs: 690_000 }]);
  assert.equal(night.skippedSteps, 1);
  assert.equal(night.quietGaps.length, 1);
  assert.equal(night.quietGaps[0]?.ms, 690_000);
  assert.equal(night.endedAt, "2026-01-01T18:41:50.000Z");
  assert.equal(night.spanMs, 710_000);
  assert.equal(night.totals.restarts, 1);
  assert.deepEqual(night.items[0]?.verdict, { verdict: "defect", file: "a.tsx", line: 4, reason: "hole" });
  assert.equal(night.items[0]?.costUsd, 0.25);
  assert.equal(night.items[0]?.outcome, "open");
});

test("a run resumed after its end has not ended", () => {
  const night = parseNight(fixtureLog(fixtureLine(0, "run-end"), fixtureLine(1, "run-resume")));
  assert.equal(night.endedAt, null);
});

test("a repeated merge counts once", () => {
  const night = parseNight(
    fixtureLog(
      fixtureLine(1, "pair-rendered", pair),
      fixtureLine(2, "finding", { templateId: pair.templateId, customerId: pair.customerId, rule: "empty-slot" }),
      fixtureLine(3, "fix-start", pair),
      fixtureLine(4, "fix-result", { ...pair, ok: true, before: "Hi ,", after: "Hi there," }),
      fixtureLine(5, "pr-opened", { ...pair, prUrl: PR }),
      fixtureLine(6, "pr-merged", { ...pair, prUrl: PR }),
      fixtureLine(7, "pr-merged", { ...pair, prUrl: PR }),
    ),
  );
  assert.equal(night.totals.fixesMerged, 1);
  assert.equal(night.totals.findings, 1);
  assert.equal(night.totals.resultsWithoutCost, 1);
  assert.equal(night.items.length, 1);
  const [item] = night.items;
  assert.equal(item?.outcome, "merged");
  assert.equal(item?.prUrl, PR);
  assert.equal(item?.before, "Hi ,");
  assert.equal(item?.after, "Hi there,");
  assert.equal(item?.costUsd, null);
  assert.equal(item?.events.length, 7);
});

test("a parked item that is later merged is merged, and the reverse is parked", () => {
  const parked = fixtureLine(1, "parked", { ...pair, reason: "test reason" });
  const judged = fixtureLine(0, "verdict", pair);
  const merged = fixtureLine(2, "pr-merged", { ...pair, prUrl: PR });
  const night = parseNight(fixtureLog(judged, parked, merged));
  assert.equal(night.items[0]?.outcome, "merged");
  assert.equal(night.totals.parked, 0);
  const again = parseNight(fixtureLog(judged, merged, parked));
  assert.equal(again.items[0]?.outcome, "parked");
  assert.equal(again.items[0]?.events[2]?.detail, "test reason");
});

test("a skipped gate is not a rejection, and a failed fix fails the item", () => {
  const gate = { ...pair, commitSha: "abc" };
  const night = parseNight(
    fixtureLog(
      fixtureLine(1, "gate-result", { ...gate, passed: false, skipped: true }),
      fixtureLine(2, "gate-result", { ...gate, passed: false, detail: "coverage" }),
      fixtureLine(3, "gate-result", { ...gate, passed: true }),
      fixtureLine(4, "fix-result", { ...pair, ok: false, error: "tests failed", cost_usd: 1 }),
    ),
  );
  assert.equal(night.totals.gateRejections, 1);
  assert.equal(night.totals.costUsd, 1);
  assert.equal(night.items[0]?.outcome, "failed");
  assert.deepEqual(
    night.items[0]?.events.map(({ label }) => label),
    ["Quality gate not asked", "Quality gate rejected", "Quality gate passed", "Fix failed"],
  );
});

test("an unknown kind is counted and the rest of the log is still read", () => {
  const night = parseNight(
    fixtureLog(fixtureLine(0, "run-start"), fixtureLine(1, "test-new-kind"), fixtureLine(2, "test-new-kind")),
  );
  assert.deepEqual(night.unknownKinds, { "test-new-kind": 2 });
  assert.equal(night.spanMs, 2000);
});

test("a pull request address outside GitHub is never offered", () => {
  const prUrl = "https://github.com.example.com/pull/1";
  const night = parseNight(fixtureLog(fixtureLine(1, "pr-opened", { ...pair, prUrl })));
  assert.equal(night.items[0]?.prUrl, null);
  assert.equal(night.items[0]?.events[0]?.detail, undefined);
});

test("work without an item id is grouped by template and customer", () => {
  const plain = { templateId: "test-template", customerId: "test-customer" };
  const night = parseNight(
    fixtureLog(
      fixtureLine(1, "pair-clean", { templateId: "test-other", customerId: "test-customer" }),
      fixtureLine(2, "finding", { ...plain, rule: "value-cut" }),
      fixtureLine(3, "fix-start", plain),
    ),
  );
  assert.equal(night.items.length, 1);
  assert.equal(night.items[0]?.events.length, 2);
  assert.equal(night.totals.clean, 1);
});

test("every event kind of the run log is known", () => {
  const lines = EVENT_KINDS.map((kind: EventKind, index) => fixtureLine(index, kind, pair));
  assert.deepEqual(parseNight(fixtureLog(...lines)).unknownKinds, {});
});

test("a broken line that no kill could have left is an error", () => {
  assert.throws(() => parseNight("not a log\n"), /line 1 is not an event/);
  assert.throws(() => parseNight('{"hello":1}\n'), /line 1 is not an event/);
  assert.throws(() => parseNight("null\n"), /line 1 is not an event/);
});

test("durations, IST clock times and money read plainly", () => {
  assert.equal(formatDuration(7_000), "7s");
  assert.equal(formatDuration(249_000), "4m 09s");
  assert.equal(formatDuration(7_500_000), "2h 05m");
  assert.equal(formatClock("2026-01-01T18:30:00.000Z"), "00:00 IST");
  assert.equal(formatClock("test"), "unknown time");
  assert.equal(formatMoney(null), "not recorded");
  assert.equal(formatMoney(0.001), "under $0.01");
  assert.equal(formatMoney(1.5), "$1.50");
});
