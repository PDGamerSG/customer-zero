import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { complaintsFrom } from "../src/complaints.ts";
import { loadCustomers } from "../src/customers.ts";
import { visibleText } from "../src/echo/visible-text.ts";
import { quotedTexts, renderReportEmail, type ReportEmailInput } from "../src/report-email.ts";
import { writeReportEmail } from "../src/report-files.ts";
import { hoursFrom, plugsFrom } from "../src/report-night.ts";
import { checkReportEmail, selfCheckLine } from "../src/report-self-check.ts";
import { buildReportData, buildReportDetails } from "../src/report.ts";
import type { EventDataMap, EventKind, LoggedEvent } from "../src/runlog.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const customers = loadCustomers(join(root, "customers/customers.json"));
const dir = mkdtempSync(join(tmpdir(), "report-email-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const none = { clean: 0, fixed: 0, parked: 0, rejected: 0 };
const hindi = { templateId: "welcome", customerId: "hindi" };
const tamil = { templateId: "welcome", customerId: "tamil" };
const step = (stepId: string) => ({ itemId: "i1", stepId, epochId: "e-attempt-1" });

/** An event at the given minute after 01:00 UTC, which is 06:30 in India. */
function at<K extends EventKind>(line: number, minute: number, kind: K, data: EventDataMap[K]): LoggedEvent {
  const ts = new Date(Date.UTC(2026, 11, 22, 1, minute)).toISOString();
  return { ts, runId: "night-1", seq: line, line, kind, data } as LoggedEvent;
}

function inputOf(events: LoggedEvent[], skipped: number[] = [], ledger = none): ReportEmailInput {
  const details = buildReportDetails(events, skipped);
  return {
    runId: "night-1",
    data: buildReportData(events, ledger),
    details,
    complaints: complaintsFrom(details, events, customers),
    plugs: plugsFrom(events),
    hours: hoursFrom(events),
  };
}

const night = [
  at(1, 0, "run-start", {}),
  at(2, 1, "pair-rendered", hindi),
  at(3, 2, "pair-rendered", tamil),
  at(4, 3, "finding", { ...hindi, rule: "raw-placeholder" }),
  at(5, 4, "step-start", step("judge")),
  at(6, 5, "step-done", step("judge")),
  at(7, 6, "step-start", step("fix")),
  at(8, 90, "run-resume", {}),
  at(9, 91, "step-skipped-already-done", step("judge")),
  at(10, 92, "step-start", step("fix")),
  at(11, 93, "step-done", step("fix")),
  at(12, 94, "fix-result", { ...hindi, ok: true, before: "Hi {name}, undefined", after: "Hi हरीश," }),
  at(13, 95, "gate-result", { ...hindi, passed: true, commitSha: "abc" }),
  at(14, 96, "pr-merged", { ...hindi, prUrl: "https://example.test/pull/1" }),
  at(15, 97, "parked", { ...tamil, reason: "value is undefined in ${title}" }),
];

test("greets by name, and by no name without a gap", () => {
  const input = inputOf(night);
  assert.match(renderReportEmail(input, "Asha", null).text, /^Good morning, Asha\.$/m);
  for (const name of ["", "  ", null]) {
    assert.match(renderReportEmail(input, name, null).text, /^Good morning\.$/m);
  }
});

test("each rule has its own complaint, and an unknown rule a plain one", () => {
  const endings = [
    ["empty-slot", "There is a hole where I should be."],
    ["sample-default-leak", "I do not know that person."],
    ["raw-placeholder", "I am not a variable."],
    ["value-cut", "You stopped halfway."],
    ["value-cut-mid-character", "You stopped halfway."],
    ["something-new", "That is not right."],
  ] as const;
  for (const [rule, ending] of endings) {
    const events = [
      at(1, 0, "finding", { ...hindi, rule }),
      at(2, 1, "fix-result", { ...hindi, ok: true, before: "Hi ,", after: "Hi," }),
      at(3, 2, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    ];
    const [complaint] = inputOf(events).complaints;
    assert.equal(complaint?.sentence, `You wrote to me: "Hi ," ${ending}`);
  }
});

test("complaints follow log order and describe each customer by id", () => {
  const ids = ["no-name", "missing-name", "one-name", "long-name", "tamil", "emoji", "ordinary", "hindi-joiner", "x"];
  const events = ids.map((customerId, index) =>
    at(index + 1, index, "pr-merged", { templateId: "t", customerId, prUrl: `pr/${index}` }),
  );
  const { complaints } = inputOf(events);
  assert.deepEqual(
    complaints.map(({ customer }) => customer),
    [
      "A customer with no name",
      "A customer with no name",
      "A customer with one name",
      "A customer with a 60-letter name",
      "A customer with a Tamil name",
      "A customer with a rocket in the name",
      "An ordinary customer",
      "A customer",
      "A customer",
    ],
  );
  assert.equal(complaints[0]?.sentence, "You wrote to me, but your words were not recorded. That is not right.");
});

test("the sections come in order, in both parts, with the self-check last", () => {
  const { html, text } = renderReportEmail(inputOf(night, [16]), null, "Checked.");
  const order = [
    "1 email fixed, 1 needs you, 2 things went wrong",
    "Good morning.",
    "Needs you",
    "welcome / tamil: value is undefined in ${title}",
    "What went wrong tonight",
    "Log line 8. Restart",
    "Log line 16. Unreadable log line",
    "Complaints received overnight",
    "The customers are invented.",
    "A customer with a Hindi name",
    "You wrote to me:",
    "https://example.test/pull/1",
    "passed abc",
    "When the plug was pulled",
    "fix (item i1)",
    "The night, hour by hour",
    "Numbers",
    "Fixes merged: 1",
    "Checked.",
  ];
  for (const part of [text, visibleText(html)]) {
    let from = 0;
    for (const fact of order) {
      const found = part.indexOf(fact, from);
      assert.notEqual(found, -1, fact);
      from = found + 1;
    }
    assert.ok(part.trimEnd().endsWith("Checked."));
  }
  assert.match(html, /<a href="https:\/\/example\.test\/pull\/1"/);
  assert.doesNotMatch(html, /<script|<img|<link/);
});

test("the subject counts in singular and plural, and says its zeros", () => {
  const subject = (events: LoggedEvent[]) => renderReportEmail(inputOf(events), null, null).subject;
  assert.equal(subject([]), "0 emails fixed, 0 need you, 0 things went wrong");
  const one = [at(1, 0, "parked", { ...hindi, reason: "r" }), at(2, 1, "run-resume", {})];
  assert.equal(subject(one), "0 emails fixed, 1 needs you, 1 thing went wrong");
  const two = [
    at(1, 0, "pr-merged", { ...hindi, prUrl: "pr/1" }),
    at(2, 1, "pr-merged", { ...tamil, prUrl: "pr/2" }),
    at(3, 2, "parked", { ...hindi, itemId: "a", reason: "r" }),
    at(4, 3, "parked", { ...tamil, itemId: "b", reason: "r" }),
  ];
  assert.equal(subject(two), "2 emails fixed, 2 need you, 0 things went wrong");
});

test("a quiet night says so and leaves out the plug", () => {
  const { text } = renderReportEmail(inputOf([]), null, null);
  assert.match(text, /Nothing needs you\./);
  assert.match(text, /Nothing went wrong that we know of\./);
  assert.match(text, /No complaints: no fix was merged\./);
  assert.match(text, /No hours were logged\./);
  assert.doesNotMatch(text, /plug|Ledger/);
  const ledger = renderReportEmail(inputOf([], [], { ...none, clean: 2 }), null, null);
  assert.match(ledger.text, /Ledger: clean 2, fixed 0, parked 0, rejected 0/);
});

test("HTML in quotes, names and reasons is escaped", () => {
  const events = [
    at(1, 0, "fix-result", { ...hindi, ok: true, before: "<b>quote</b>", after: '"<i>"' }),
    at(2, 1, "pr-merged", { ...hindi, prUrl: "javascript:<x>" }),
    at(3, 2, "parked", { ...tamil, reason: "<script>reason</script>" }),
  ];
  const { html } = renderReportEmail(inputOf(events), "<u>name</u> & co", null);
  assert.doesNotMatch(html, /<b>|<i>|<u>|<x>|<script|<a /);
  for (const escaped of ["&lt;b&gt;quote", "&quot;&lt;i&gt;&quot;", "&lt;script&gt;reason", "&lt;u&gt;name&lt;/u&gt; &amp; co"]) {
    assert.ok(html.includes(escaped), escaped);
  }
});

test("a restart says which step was cut, what was kept and whether it ran again", () => {
  assert.deepEqual(plugsFrom(night), [
    { time: "22 Dec, 08:00 IST", cut: "fix (item i1)", kept: ["judge"], ranAgain: true },
  ]);
  const twice = [
    at(1, 0, "step-start", step("judge")),
    at(2, 1, "run-resume", {}),
    at(3, 2, "run-resume", {}),
    at(4, 3, "step-skipped-already-done", step("prove")),
  ];
  assert.deepEqual(
    plugsFrom(twice).map(({ cut, kept, ranAgain }) => [cut, kept, ranAgain]),
    [
      ["judge (item i1)", [], false],
      [null, ["prove"], false],
    ],
  );
  const { text } = renderReportEmail(inputOf(twice), null, null);
  assert.match(text, /Step that was cut: no step was running\nSteps that were kept: prove/);
  assert.match(text, /The cut step ran again: no/);
});

test("the hours are Indian hours, quiet ones included, and repeats count once", () => {
  const events = [...night, at(16, 150, "pair-rendered", hindi), at(17, 151, "pr-merged", { ...hindi, prUrl: "https://example.test/pull/1" })];
  assert.deepEqual(
    hoursFrom(events).map(({ hour, rendered, merged, restarts }) => [hour, rendered, merged, restarts]),
    [
      ["22 Dec, 06:00 IST", 2, 0, 0],
      ["22 Dec, 07:00 IST", 0, 0, 0],
      ["22 Dec, 08:00 IST", 0, 1, 1],
      ["22 Dec, 09:00 IST", 0, 0, 0],
    ],
  );
});

test("the real report is whole for every awkward reader, broken quotes and all", () => {
  const input = inputOf(night);
  const render = (name: string | null) => renderReportEmail(input, name, null);
  const result = checkReportEmail(render, customers, quotedTexts(input));
  assert.deepEqual(result, { checked: 10, whole: 10, failed: [] });
  assert.equal(
    selfCheckLine(result),
    "This report is an email too. We rendered it for 10 awkward readers before sending it: 10 of 10 came out whole.",
  );
});

test("the self-check finds a planted hole and names who sees it", () => {
  const holed = (name: string | null) => {
    const greeting = `Good morning, ${name ?? ""}.`;
    return { subject: "s", text: greeting, html: `<p>${greeting}</p>` };
  };
  const result = checkReportEmail(holed, customers);
  assert.deepEqual(result, { checked: 10, whole: 8, failed: ["no-name", "missing-name"] });
  assert.match(selfCheckLine(result), /8 of 10 came out whole\. It did not for: no-name, missing-name\.$/);
});

test("a raw word in our own text is found even when a quote holds one too", () => {
  const broken = () => ({ subject: "s", text: "Total: undefined. It said: was undefined", html: "" });
  const [reader] = customers.filter(({ id }) => id === "no-name");
  assert.ok(reader);
  const result = checkReportEmail(broken, [reader], ["was undefined"]);
  assert.equal(result.whole, 0);
  assert.match(selfCheckLine(result), /1 awkward reader before/);
});

const cli = (...args: string[]) =>
  spawnSync(process.execPath, [join(root, "src/report-cli.ts"), ...args], { encoding: "utf8" });

function writeLog(): void {
  const lines = night.map(({ line, ...event }) => JSON.stringify(event));
  writeFileSync(join(dir, "night.jsonl"), `${lines.join("\n")}\n{"ts":"`);
}

test("writes both files beside the log, with the self-check as the last line", () => {
  writeLog();
  const paths = writeReportEmail(dir, customers);
  assert.deepEqual(paths, { html: join(dir, "report.html"), text: join(dir, "report.txt") });
  assert.match(readFileSync(paths.text, "utf8"), /10 of 10 came out whole\.\n$/);
  assert.match(readFileSync(paths.html, "utf8"), /Log line 16\. Unreadable log line/);
});

test("report-cli prints the two paths, and exits 2 for a wrong call or a missing log", () => {
  writeLog();
  const ran = cli(dir);
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout, `${join(dir, "report.html")}\n${join(dir, "report.txt")}\n`);
  for (const args of [[], [dir, dir]]) {
    const wrong = cli(...args);
    assert.equal(wrong.status, 2);
    assert.match(wrong.stderr, /Usage/);
  }
  const missing = cli(join(dir, "nowhere"));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /No night\.jsonl/);
});
