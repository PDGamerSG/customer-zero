import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createRunLog, readRunLog } from "../src/runlog.ts";

const dir = mkdtempSync(join(tmpdir(), "runlog-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const pair = { templateId: "welcome", customerId: "hindi" };
const seqs = (path: string) => readRunLog(path).events.map(({ seq, line }) => [seq, line]);

test("writes events and continues seq after reopening", () => {
  const first = createRunLog(join(dir, "nested"), "night-1");
  first.event("run-start", {});
  first.event("pair-rendered", pair);
  createRunLog(join(dir, "nested"), "night-1").event("run-resume", {});

  const { events, skippedLines } = readRunLog(first.path);
  assert.deepEqual(seqs(first.path), [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual(skippedLines, []);
  assert.equal(events[1]?.kind, "pair-rendered");
  assert.equal(events[1]?.runId, "night-1");
  assert.deepEqual(events[1]?.data, pair);
  assert.equal(new Date(events[1]?.ts ?? "").toISOString(), events[1]?.ts);
});

for (const [label, fragment] of [
  ["inside the data", '{"ts":"2026-12-22T01:00:00.000Z","runId":"r","seq":2,"ki'],
  ["after one character", "{"],
] as const) {
  test(`skips a line cut ${label}, then and after a restart`, () => {
    const log = createRunLog(dir, `cut-${fragment.length}`);
    log.event("run-start", {});
    appendFileSync(log.path, fragment);
    assert.deepEqual(seqs(log.path), [[1, 1]]);
    assert.deepEqual(readRunLog(log.path).skippedLines, [2]);

    const resumed = createRunLog(dir, `cut-${fragment.length}`);
    resumed.event("run-resume", {});
    resumed.event("run-end", {});
    assert.deepEqual(seqs(log.path), [[1, 1], [2, 3], [3, 4]]);
    assert.deepEqual(readRunLog(log.path).skippedLines, [2]);
  });
}

test("writes to the file name it is given", () => {
  const log = createRunLog(join(dir, "named"), "night-2", "night.jsonl");
  log.event("agent-waiting", { reason: "quota", minutes: 10 });
  assert.equal(log.path, join(dir, "named", "night.jsonl"));
  assert.equal(readRunLog(log.path).events[0]?.runId, "night-2");
});

test("reads back step, case and item events", () => {
  const log = createRunLog(dir, "crew");
  const checked = { caseId: "c1", pairs: 4, settled: 3, findings: 1 };
  const gate = { ...pair, itemId: "i1", passed: false, skipped: true, commitSha: "aaa" };
  log.event("step-start", { step: "plan" });
  log.event("step-done", { step: "plan" });
  log.event("case-checked", checked);
  log.event("gate-result", gate);
  assert.deepEqual(
    readRunLog(log.path).events.map(({ kind, data }) => [kind, data]),
    [
      ["step-start", { step: "plan" }],
      ["step-done", { step: "plan" }],
      ["case-checked", checked],
      ["gate-result", gate],
    ],
  );
});

test("does not glue an event to a whole line that lost its newline", () => {
  const path = join(dir, "bare.jsonl");
  const line = { ts: "2026-12-22T01:00:00.000Z", runId: "bare", seq: 7, kind: "run-start", data: {} };
  writeFileSync(path, JSON.stringify(line));
  createRunLog(dir, "bare").event("run-end", {});
  assert.deepEqual(seqs(path), [[7, 1], [8, 2]]);
});

for (const [label, text] of [
  ["text that is not a cut line", "hello"],
  ["a value that is not an object", "null"],
  ["an unknown kind", '{"ts":"t","runId":"r","seq":1,"kind":"odd","data":{}}'],
  ["missing data", '{"ts":"t","runId":"r","seq":1,"kind":"run-end","data":null}'],
] as const) {
  test(`rejects ${label}`, () => {
    const path = join(dir, "bad.jsonl");
    writeFileSync(path, `${text}\n`);
    assert.throws(() => readRunLog(path), /line 1 is not an event/);
  });
}
