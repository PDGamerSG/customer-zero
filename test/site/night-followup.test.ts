import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findProblems, publishCommand, type Files } from "../../site/scripts/publish.ts";
import { cleanDeep, cleanText } from "../../site/src/lib/clean-text.ts";
import { parseNight } from "../../site/src/lib/night-log.ts";
import { bandsOf, scaleOf } from "../../site/src/night/axis.ts";
import { groupByRole, handoffSentence } from "../../site/src/night/roles.ts";
import { readStory } from "../../site/src/night/story.ts";
import { buildTimeline, groupMarks, listRows } from "../../site/src/night/timeline.ts";
import { emailCount, headOf, needCount, shortLength } from "../../site/src/night/words.ts";

function at(minutes: number): string {
  return new Date(Date.UTC(2026, 0, 1, 17, 30, 0) + minutes * 60_000).toISOString();
}

/** A test fixture line, `minutes` after the start of an invented night. */
function line(minutes: number, kind: string, data: object = {}): string {
  return JSON.stringify({ ts: at(minutes), runId: "test-run", seq: 1, kind, data });
}

const log = (...lines: string[]): string => lines.join("\n");

const pair = { templateId: "test-template.first-send", customerId: "no-name" };
const item = { ...pair, itemId: "item-a" };
const step = { itemId: "item-a", stepId: "judge", epochId: "e1" };

test("a finding or a parking alone makes no item, but the parking still needs you", () => {
  const story = readStory(
    log(
      line(0, "finding", { ...pair, rule: "empty-slot" }),
      line(1, "parked", { ...pair, itemId: "rule-a", reason: "a rule" }),
      line(2, "parked", { ...pair, templateId: "other.case", itemId: "rule-b", reason: "a rule" }),
    ),
  );
  assert.deepEqual(story.items, []);
  assert.equal(story.needs.length, 1);
  assert.equal(story.needs[0]?.count, 2);
  assert.deepEqual(story.needs[0]?.names, ["Other, case", "Test template, first send"]);
});

test("a finding joins the one item of its pair, and is left out when there are two", () => {
  const finding = line(0, "finding", { ...pair, rule: "empty-slot" });
  const first = line(1, "verdict", item);
  const one = parseNight(log(finding, first));
  assert.equal(one.items[0]?.events.length, 2);
  const two = parseNight(log(finding, first, line(2, "verdict", { ...pair, itemId: "item-b" })));
  assert.deepEqual(two.items.map(({ events }) => events.length), [1, 1]);
});

test("items are ordered by when their work began, and a lane does not start at the scan", () => {
  const story = readStory(
    log(
      line(0, "finding", { ...item, rule: "empty-slot" }),
      line(1, "verdict", { ...pair, itemId: "item-b" }),
      line(2, "step-start", step),
      line(3, "verdict", item),
    ),
  );
  assert.deepEqual(story.items.map(({ id }) => id), ["item-b", "item-a"]);
  assert.equal(buildTimeline(story).lanes[1]?.fromTs, at(2));
});

test("a reason loses its verdict code, and catalogue texts are not called emails", () => {
  const story = readStory(
    log(
      line(0, "parked", { ...pair, itemId: "a", reason: "needs-person: check the date" }),
      line(1, "parked", { templateId: "catalogue", customerId: "one-name", itemId: "b", reason: "note: x" }),
    ),
  );
  assert.deepEqual(
    story.needs.map(({ reason, inApp }) => [reason, inApp]),
    [["Check the date", false], ["Note: x", true]],
  );
  assert.equal(needCount(1, true), "1 text in the app");
  assert.equal(needCount(2, true), "2 texts in the app");
  assert.equal(needCount(1, false), "1 email");
});

test("items with a fix come first, and items with only a ruling follow under a line", () => {
  const other = { ...pair, itemId: "item-b" };
  const timeline = buildTimeline(
    readStory(log(line(0, "verdict", item), line(1, "verdict", other), line(2, "fix-start", other))),
  );
  assert.deepEqual(
    timeline.lanes.map(({ item: { id }, tried }) => [id, tried]),
    [["item-b", true], ["item-a", false]],
  );
  assert.deepEqual(listRows(timeline).map(({ type }) => type), ["lane", "judged", "lane"]);
});

test("crew errors are listed by line, and a hostile check gives one line of counts", () => {
  const story = readStory(
    log(
      line(0, "crew-error", { where: "reporter", message: "it broke" }),
      line(1, "hostile-checked", { passed: 3, blockedAtInput: 1, heldCauses: 1 }),
    ),
  );
  assert.deepEqual([story.wrong[0]?.what, story.wrong[0]?.line], ["Crew error", 1]);
  assert.equal(story.wrong[0]?.detail, "reporter: it broke");
  assert.equal(
    story.night.hostileLine,
    "4 hostile checks passed, 1 kind of finding held for private review.",
  );
  assert.equal(readStory(line(0, "hostile-checked", { passed: 1 })).night.hostileLine, null);
});

test("long idle time is squeezed, named, and leaves the work most of the line", () => {
  const story = readStory(
    log(
      line(0, "step-start", step),
      line(30, "verdict", item),
      line(31, "step-done", step),
      line(32, "queue-empty", { rendered: 4, open: 0, settled: 4 }),
      line(100, "agent-progress", { seconds: 5 }),
      line(256, "run-end"),
    ),
  );
  const { gaps, lanes } = buildTimeline(story);
  assert.deepEqual(gaps.map(({ label }) => label), ["Nothing left to fix, 3h 45m"]);
  assert.ok(gaps[0]!.width <= 30);
  assert.ok(lanes[0]!.to - lanes[0]!.from >= 70 * (30 / 31));
});

test("a long step is work, a short gap is not marked, and a wait for the agent is quiet", () => {
  const busy = log(line(0, "step-start", step), line(40, "step-done", step), line(49, "run-end"));
  assert.deepEqual(readStory(busy).idle, []);
  const waiting = log(
    line(0, "step-start", step),
    line(1, "agent-waiting", { reason: "quota", minutes: 14 }),
    line(15, "step-done", step),
  );
  assert.deepEqual(
    bandsOf(readStory(waiting).idle, scaleOf(Date.parse(at(0)), Date.parse(at(15)))).map(
      ({ label }) => label,
    ),
    ["Quiet for 14m"],
  );
});

test("names of bands take two rows at most, then only the length, then none", () => {
  const stretch = (minutes: number) => ({
    from: Date.parse(at(minutes)),
    to: Date.parse(at(minutes + 11)),
    nothingLeft: true,
  });
  const idle = [0, 11, 22, 33, 44, 55, 66, 77].map((minutes) => stretch(minutes));
  const bands = bandsOf(idle, scaleOf(Date.parse(at(0)), Date.parse(at(88)), idle));
  assert.ok(bands.some(({ text }) => text === "11m"));
  assert.ok(bands.some(({ row }) => row === null));
  assert.ok(bands.every(({ row }) => row === null || row === 0 || row === 1));
});

test("handoffs group the events under the role that did them", () => {
  const story = readStory(
    log(
      line(0, "step-start", step),
      line(1, "handoff", { ...item, from: "inspector", to: "judge", reason: "finding" }),
      line(2, "verdict", item),
      line(3, "handoff", { ...item, from: "judge", to: "builder", reason: "real" }),
      line(4, "step-done", step),
      line(5, "fix-start", item),
    ),
  );
  const [first] = story.items;
  assert.deepEqual(
    groupByRole(first!.events).map(({ role, events }) => [role, events.map(({ line: n }) => n)]),
    [["inspector", [1, 2, 5]], ["judge", [3, 4]], ["builder", [6]]],
  );
  assert.equal(first!.events[3]?.detail, "judge to builder: real");
  assert.equal(handoffSentence({ from: "judge", to: "builder" }), "Judge handed over to Builder");
});

test("close marks share one set of words", () => {
  const mark = (x: number, n: number) => ({ shape: "merged" as const, x, line: n, ts: at(0) });
  const groups = groupMarks([mark(50, 3), mark(1, 1), mark(2, 2)]);
  assert.deepEqual(groups.map(({ words }) => words.length), [2, 1]);
  assert.equal(groups[0]?.words[0], "Merged, 23:00 IST");
});

test("invisible filler goes, spaces collapse, and a joiner that spells something stays", () => {
  assert.equal(cleanText("\ufeffHi\u00ad \u034f\u200b  there\u200e\u202e\n"), "Hi there");
  assert.equal(cleanText("क\u200dष \u200c\u200c x"), "क\u200dष x");
  assert.deepEqual(cleanDeep({ a: ["x  y", 1, null] }), { a: ["x y", 1, null] });
});

test("long texts are cut at a word", () => {
  assert.equal(headOf("short"), null);
  assert.equal(headOf(`${"word ".repeat(50)}`), "word ".repeat(44).trim());
  assert.equal(headOf("x".repeat(300))?.length, 220);
  assert.equal(emailCount(1), "1 email");
  assert.equal(emailCount(3), "3 emails");
  assert.equal(shortLength(14 * 60_000), "14m");
});

test("files with private things are refused, naming the line and not the text", () => {
  const bad: [string, RegExp][] = [
    ["at /Users/someone/app", /home folder/],
    ["at /home/someone/app", /home folder/],
    ["mail a.person@company.org.", /email address/],
    [`key ghp_${"a1".repeat(18)}`, /token/],
    [line(0, "verdict", { customerId: "hostile-link" }), /hostile/],
  ];
  for (const [text, what] of bad) {
    const [problem, ...others] = findProblems("night.jsonl", `ok\n${text}`);
    assert.match(problem!, what);
    assert.match(problem!, /line 2/);
    assert.deepEqual(others, []);
  }
  const fine = "a@example.com b@mail.example.com pkg@1.9.0 @scope/name risk-assessment /home/";
  assert.deepEqual(findProblems("night.jsonl", fine), []);
});

function memory(start: Record<string, string>): { files: Files; saved: Map<string, string> } {
  const saved = new Map(Object.entries(start));
  const files: Files = {
    read: (path) => saved.get(path) ?? null,
    write: (path, text) => void saved.set(path, text),
  };
  return { files, saved };
}

const publish = (files: Files, ...argv: string[]) =>
  publishCommand(argv, (folder) => folder, "data", files);

test("a run is copied and listed, and publishing it again replaces its entry", () => {
  const night = line(0, "run-start");
  const { files, saved } = memory({ "run/night.jsonl": night, "data/runs.json": "[]\n" });
  assert.equal(publish(files, "run", "First", "--trial").code, 0);
  assert.equal(saved.get("data/test-run/night.jsonl"), night);
  saved.set("run/supervisor.jsonl", JSON.stringify({ ts: at(0), kind: "plug-off" }));
  assert.equal(publish(files, "run", "Second").code, 0);
  assert.deepEqual(JSON.parse(saved.get("data/runs.json")!), [
    {
      id: "test-run",
      label: "Second",
      path: "data/test-run/night.jsonl",
      supervisor: "data/test-run/supervisor.jsonl",
    },
  ]);
});

test("nothing is written when a run is refused", () => {
  const cases: Record<string, string>[] = [
    {},
    { "run/night.jsonl": "not a log" },
    { "run/night.jsonl": line(0, "run-start"), "run/supervisor.jsonl": "/Users/me/x" },
    { "run/night.jsonl": line(0, "run-start"), "data/runs.json": "{}" },
    { "run/night.jsonl": line(0, "run-start"), "data/runs.json": "{" },
  ];
  for (const start of cases) {
    const { files, saved } = memory(start);
    const result = publish(files, "run", "Label");
    assert.equal(result.code, 1);
    assert.match(result.message, /^Not published/);
    assert.deepEqual(Object.fromEntries(saved), start);
  }
  for (const argv of [[], ["run"], ["run", "a", "b"], ["--nope"]]) {
    assert.match(publish(memory({}).files, ...argv).message, /^Usage/);
  }
});

test("the command exits with code 1 and says why", () => {
  const script = fileURLToPath(new URL("../../site/scripts/publish-run.ts", import.meta.url));
  const run = spawnSync(process.execPath, [script, "no-such-folder", "Label"], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no night\.jsonl/);
});
