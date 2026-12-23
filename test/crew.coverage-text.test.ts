import assert from "node:assert/strict";
import { test } from "node:test";
import { uncoveredText } from "../src/crew/coverage.ts";

test("names the line, else the file's counts, else says only that something is not run", () => {
  const file = { path: "a.ts", lines: 2, conditions: 4 };
  const line = { line: 3, lineHits: 0, conditions: 0, coveredConditions: 0 };
  assert.deepEqual(uncoveredText([{ ...file, uncovered: [line, { ...line, line: 4, lineHits: 1, conditions: 4, coveredConditions: 2 }] }]), [
    "- a.ts:3 the line is not run by any test",
    "- a.ts:4 2 of 4 branches are not run by any test",
  ]);
  assert.deepEqual(uncoveredText([{ ...file, uncovered: [] }]), [
    "- a.ts: 2 new lines and 4 new branches are not run by any test",
  ]);
  assert.deepEqual(uncoveredText([]), ["- a branch of the changed code is not run by any test"]);
});
