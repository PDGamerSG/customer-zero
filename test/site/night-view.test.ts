import assert from "node:assert/strict";
import { test } from "node:test";
import { loadRun, loadRunList, storyFrom, type Fetcher } from "../../site/src/night/load.ts";
import { parsePlugPulls } from "../../site/src/night/restarts.ts";
import { isSafePath, parseRunList, pickRun } from "../../site/src/night/runs.ts";
import { readStory } from "../../site/src/night/story.ts";
import { hourMarks, scaleOf } from "../../site/src/night/axis.ts";
import { buildTimeline, listRows, shapeOf } from "../../site/src/night/timeline.ts";
import { cutLinesNote, resultSentence, templateName, timingLine } from "../../site/src/night/words.ts";

/** A test fixture line, `minutes` after the start of an invented night. */
function line(minutes: number, kind: string, data: object = {}): string {
  const ts = at(minutes);
  return JSON.stringify({ ts, runId: "test-run", seq: minutes, kind, data });
}

function at(minutes: number): string {
  return new Date(Date.UTC(2026, 0, 1, 17, 30, 0) + minutes * 60_000).toISOString();
}

const pair = { templateId: "test-template", customerId: "no-name", itemId: "item-a" };
const bad = { templateId: "test-template", customerId: "hostile-link", itemId: "item-b" };
const step = (stepId: string) => ({ itemId: "item-a", stepId, epochId: "e1" });

const LOG = [
  line(0, "run-start"),
  line(1, "step-start", step("judge")),
  line(2, "verdict", { ...pair, verdict: "real-defect", file: "a.tsx", line: 3, reason: "hole" }),
  line(3, "step-done", step("judge")),
  line(4, "step-start", step("prove")),
  line(40, "run-resume"),
  line(41, "step-skipped-already-done", step("judge")),
  line(42, "step-start", step("prove")),
  line(43, "step-done", step("prove")),
  line(44, "fix-result", { ...pair, ok: false, error: "tests failed" }),
  line(45, "gate-result", { ...pair, passed: false, detail: "coverage" }),
  line(46, "parked", { ...pair, reason: "test reason" }),
  line(47, "fix-result", { ...bad, ok: true, before: "secret before", after: "secret after" }),
  line(48, "gate-result", { ...bad, passed: false, detail: "secret detail" }),
  line(49, "parked", { ...bad, reason: "secret reason" }),
  line(120, "run-end"),
].join("\n");

test("only plain relative paths are accepted", () => {
  for (const path of ["data/night.jsonl", "./data/night.jsonl"]) assert.equal(isSafePath(path), true);
  const unsafe = [
    "/etc/x",
    "//example.com/x",
    "https://example.com/x",
    "data:text/plain,x",
    "../x",
    "data/../../x",
    "data/%2e%2e/x",
    "data\\x",
    ".\t./x",
    "",
    4,
  ];
  for (const path of unsafe) assert.equal(isSafePath(path), false, String(path));
});

test("the run list keeps sound entries and ?run picks one, else the last", () => {
  const runs = parseRunList([
    { id: "a", label: "A", path: "data/a.jsonl", supervisor: "../x" },
    null,
    { id: "bad", label: "Bad", path: "/x" },
    { id: "b", label: "B", path: "data/b.jsonl", supervisor: "data/s.jsonl", trial: true },
  ]);
  assert.deepEqual(
    runs.map(({ id, trial, supervisor }) => [id, trial, supervisor]),
    [["a", false, undefined], ["b", true, "data/s.jsonl"]],
  );
  assert.equal(pickRun(runs, "?run=a")?.id, "a");
  assert.equal(pickRun(runs, "?run=none")?.id, "b");
  assert.equal(pickRun([], ""), null);
  assert.deepEqual(parseRunList({}), []);
});

test("the sentences handle none, one and many", () => {
  assert.equal(resultSentence(9, 3), "9 fixes merged, 3 left for you.");
  assert.equal(resultSentence(1, 1), "1 fix merged, 1 left for you.");
  assert.equal(resultSentence(0, 0), "No fixes merged, none left for you.");
  assert.match(cutLinesNote(1), /^1 line was/);
  assert.match(cutLinesNote(2), /^2 lines were/);
  assert.equal(templateName("document-invite.first_send"), "Document invite, first send");
  assert.equal(templateName("access-auth-2fa.code"), "Access auth 2FA, code");
});

test("the timing line says start, end, length, cost and what has no cost", () => {
  const { night } = readStory(LOG);
  assert.equal(timingLine(night), "23:00 IST to 01:00 IST, 2h 00m, $0.00 spent, cost not recorded for 2 results.");
  const open = readStory(line(0, "verdict", { ...pair, cost_usd: 1.5 })).night;
  assert.equal(timingLine(open), "From 23:00 IST, 0s, $1.50 spent.");
});

test("a cost that is not a number does not spoil the total", () => {
  const story = readStory(line(0, "verdict", { ...pair, cost_usd: "free" }));
  assert.equal(story.night.totals.costUsd, 0);
});

test("no text of a hostile item is left in the story's views", () => {
  const story = readStory(LOG);
  assert.equal(story.items[1]?.isPrivate, true);
  assert.doesNotMatch(JSON.stringify([story.items, story.wrong, story.restarts]), /secret/);
  assert.equal(story.needs[0]?.reason, "test reason");
  assert.doesNotMatch(JSON.stringify(story.needs), /secret/);
});

test("a restart says what was kept, what was cut and whether it was planned", () => {
  const [restart] = readStory(LOG).restarts;
  assert.equal(restart?.label, "Killed and restarted, 23:40 IST");
  const named = { name: "Test template", customer: "No name" };
  assert.deepEqual(restart?.kept, [{ ...named, step: "judge", line: 7 }]);
  assert.deepEqual(restart?.cut, [{ ...named, step: "prove", line: 5, ranAgain: true }]);
  const pulled = JSON.stringify({ ts: at(30), kind: "plug-pulled" });
  assert.match(readStory(LOG, pulled).restarts[0]!.label, /^Planned kill/);
  const early = JSON.stringify({ ts: at(2), kind: "plug-pulled" });
  assert.match(readStory(LOG, early).restarts[0]!.label, /^Killed/);
  assert.deepEqual(parsePlugPulls('nonsense\nnull\n{"kind":"plug-pulled"}\n'), []);
});

test("what went wrong lists failed fixes, refusals and restarts by line", () => {
  assert.deepEqual(
    readStory(LOG).wrong.map(({ line: number, what, detail }) => [number, what, detail]),
    [
      [6, "Killed and restarted, 23:40 IST", null],
      [10, "Fix failed", "tests failed"],
      [11, "Quality gate rejected", "coverage"],
      [14, "Quality gate rejected", null],
    ],
  );
});

test("the timeline orders lanes, marks them and places cuts and gaps", () => {
  const timeline = buildTimeline(readStory(LOG));
  assert.deepEqual(timeline.lanes.map(({ item }) => item.id), ["item-a", "item-b"]);
  assert.deepEqual(
    timeline.lanes[0]?.marks.map(({ shape }) => shape),
    ["verdict", "test", "fix-failed", "gate-refused"],
  );
  assert.equal(timeline.cuts[0]!.x, timeline.gaps[0]!.x + timeline.gaps[0]!.width);
  assert.deepEqual(timeline.gaps.map(({ label }) => label), ["Quiet for 36m", "Quiet for 1h 11m"]);
  assert.deepEqual(listRows(timeline).map(({ type }) => type), ["lane", "gap", "cut", "lane", "gap"]);
});

test("hour marks fall on whole IST hours and thin out on a long run", () => {
  const from = Date.parse(at(10));
  assert.deepEqual(hourMarks(from, from + 2 * 3_600_000).map(({ label }) => label), ["00:00", "01:00"]);
  assert.ok(hourMarks(from, from + 30 * 3_600_000).length <= 8);
  assert.deepEqual(hourMarks(Number.NaN, Number.NaN), []);
});

test("positions stay on the line, and unreadable times sit at the start", () => {
  const scale = scaleOf(Date.parse(at(0)), Date.parse(at(10)));
  assert.equal(scale(at(5)), 50);
  assert.equal(scale(at(20)), 100);
  assert.equal(scale("never"), 0);
});

test("each kind of event has its own mark or none", () => {
  const event = (kind: "gate-result" | "fix-result" | "pr-merged" | "parked", label: string) =>
    shapeOf({ kind, ts: at(0), line: 1, label });
  assert.equal(event("gate-result", "Quality gate passed"), "gate-passed");
  assert.equal(event("gate-result", "Quality gate not asked"), "gate-skipped");
  assert.equal(event("fix-result", "Fix worked"), "fix");
  assert.equal(event("pr-merged", "Merged"), "merged");
  assert.equal(event("parked", "Parked"), null);
});

test("an item with no readable time does not break the line", () => {
  const broken = JSON.stringify({ ts: "never", runId: "r", seq: 1, kind: "verdict", data: pair });
  const [lane] = buildTimeline(readStory(broken)).lanes;
  assert.deepEqual([lane?.from, lane?.to, lane?.fromTs], [0, 0, ""]);
});

test("a file that is not a run log is refused", () => {
  for (const text of ["", "hello\n", '{"a":1}\n']) {
    assert.deepEqual(storyFrom(text), { error: "not-a-log" });
  }
});

/** Serves the given files; "boom" fails as a lost connection does. */
function serving(files: Record<string, string>): Fetcher {
  return async (path) => {
    if (path === "boom") throw new Error("offline");
    const body = files[path];
    return new Response(body ?? "", { status: body === undefined ? 404 : 200 });
  };
}

test("the run list is empty when it is missing or unreadable", async () => {
  assert.deepEqual(await loadRunList(serving({})), []);
  assert.deepEqual(await loadRunList(serving({ "./data/runs.json": "{" })), []);
  const list = JSON.stringify([{ id: "a", label: "A", path: "a.jsonl" }]);
  assert.equal((await loadRunList(serving({ "./data/runs.json": list }))).length, 1);
});

test("a published run is loaded with its supervisor file", async () => {
  const fetcher = serving({ "a.jsonl": LOG, s: JSON.stringify({ ts: at(30), kind: "plug-pulled" }) });
  const run = { id: "a", label: "A", path: "a.jsonl" };
  const loaded = await loadRun(fetcher, { ...run, supervisor: "s" });
  assert.ok("story" in loaded);
  assert.match(loaded.story.restarts[0]!.label, /^Planned kill/);
  assert.ok("story" in (await loadRun(fetcher, { ...run, supervisor: "boom" })));
  assert.deepEqual(await loadRun(fetcher, { ...run, path: "gone" }), { error: "unreachable" });
});
