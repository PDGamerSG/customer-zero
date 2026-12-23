import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createRunLog } from "../src/runlog.ts";

const root = mkdtempSync(join(tmpdir(), "recount-cli-"));
after(() => rmSync(root, { recursive: true, force: true }));

/** A run folder with a log of one short night. */
function runFolder(name: string): string {
  const folder = join(root, name);
  const log = createRunLog(folder, "night");
  log.event("run-start", {});
  log.event("run-end", {});
  return folder;
}

function recount(...args: string[]) {
  const cwd = join(import.meta.dirname, "..");
  return spawnSync(process.execPath, ["src/recount-cli.ts", ...args], { cwd, encoding: "utf8" });
}

test("exits 0 when every check is ok", () => {
  const result = recount(runFolder("ok"), "--min-hours", "0");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /All 4 checks passed\.\n$/);
});

test("exits 1 when a check fails, with six hours asked by default", () => {
  const result = recount(runFolder("short"));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /of at least 6h 0m 0s .*FAILED/);
});

test("compares report.md when the folder has one", () => {
  const folder = runFolder("report");
  writeFileSync(join(folder, "report.md"), "# Morning report\n");
  const result = recount(folder, "--min-hours", "0");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Check report-matches-log: .*FAILED\n1 of 5 checks failed\.\n$/);
});

test("exits 2 with a message for a wrong call or a missing or broken log", () => {
  const folder = runFolder("wrong");
  const broken = join(root, "broken");
  mkdirSync(broken);
  writeFileSync(join(broken, "night.jsonl"), "not an event\n");
  const calls: [string[], RegExp][] = [
    [[], /Give exactly one run folder/],
    [[folder, folder], /Give exactly one run folder/],
    [[folder, "--min-hours", "six"], /--min-hours must be a number/],
    [[folder, "--min-hours", ""], /--min-hours must be a number/],
    [[folder, "--hours", "1"], /Unknown option/],
    [[join(root, "absent")], /No run log at .*night\.jsonl/],
    [[broken], /line 1 is not an event/],
  ];
  for (const [args, message] of calls) {
    const result = recount(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, message);
    assert.match(result.stderr, /Usage: /);
  }
});
