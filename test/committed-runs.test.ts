import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { loadCustomers } from "../src/customers.ts";
import { recountRun } from "../src/recount.ts";
import { readRunLog } from "../src/runlog.ts";

const projectDir = join(import.meta.dirname, "..");
const runsDir = join(projectDir, "runs");
const officialNight = "night-20261223-084731";
/** The hours `npm run recount` asks for when none are given. */
const minHours = 6;
const hostileIds = loadCustomers(join(projectDir, "customers", "customers.json"))
  .filter(({ kind }) => kind === "hostile")
  .map(({ id }) => id);

/** Every folder under runs/, at any depth, that holds both a log and a report. */
const folders = readdirSync(runsDir, { recursive: true, encoding: "utf8" })
  .map((path) => join(runsDir, path))
  .filter((path) => ["night.jsonl", "report.md"].every((file) => existsSync(join(path, file))))
  .map((path) => relative(runsDir, path))
  .sort();

function checksOf(folder: string) {
  const log = readRunLog(join(runsDir, folder, "night.jsonl"));
  const report = readFileSync(join(runsDir, folder, "report.md"), "utf8");
  return recountRun(log, report, minHours, hostileIds).checks;
}

test("there are committed runs to recount, the official night among them", () => {
  assert.ok(folders.includes(officialNight), `found: ${folders.join(", ") || "none"}`);
});

for (const folder of folders) {
  test(`the report of ${folder} matches its log`, () => {
    const check = checksOf(folder).find(({ name }) => name === "report-matches-log");
    assert.equal(check?.ok, true, check?.detail);
  });
}

test("the official night passes all 5 checks", () => {
  const checks = checksOf(officialNight);
  assert.equal(checks.length, 5);
  assert.deepEqual(checks.filter(({ ok }) => !ok), []);
});
