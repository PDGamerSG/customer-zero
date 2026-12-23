import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { parseNightOptions, readLimits, UsageError } from "../src/crew/night-options.ts";
import { loadCrewTarget } from "../src/crew/target-config.ts";

const root = mkdtempSync(join(tmpdir(), "config-"));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, "targets"));

const projectDir = join(import.meta.dirname, "..");
const targetFile = join(projectDir, "targets/documenso.json");
const documenso = JSON.parse(readFileSync(targetFile, "utf8")) as { crew: Record<string, unknown> };

function written(crew: unknown): string {
  const path = join(root, "targets", "demo.json");
  writeFileSync(path, JSON.stringify({ ...documenso, crew }));
  return path;
}

test("loads the documenso crew target", () => {
  const loaded = loadCrewTarget(targetFile, {});
  assert.equal(loaded.remote, "fork");
  assert.equal(loaded.crew.slotsDir, join(projectDir, "../targets/worktrees"));
  assert.equal(loaded.crew.gate.required, true);
  assert.equal(loaded.catalogue, join(loaded.config.repoPath, "packages/lib/translations/en/web.po"));
  // The environment cannot switch the gate off.
  assert.equal(loadCrewTarget(targetFile, { GATE_REQUIRED: "false" }).crew.gate.required, true);
  assert.equal(loadCrewTarget(written({ ...documenso.crew, catalogue: null }), {}).catalogue, null);
});

test("names the wrong key of a crew target", () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ remote: "" }, /"crew\.remote"/],
    [{ slots: 5 }, /"crew\.slots"/],
    [{ links: ["../out"] }, /"crew\.links"/],
    [{ testDir: "/abs" }, /"crew\.testDir"/],
    [{ gate: { required: "yes", pollMs: 1, timeoutMs: 1 } }, /"crew\.gate\.required"/],
    [{ checks: { pollMs: 0, timeoutMs: 1 } }, /"crew\.checks\.pollMs"/],
    [{ builderNotes: "note" }, /"crew\.builderNotes"/],
  ];
  for (const [change, message] of cases) {
    assert.throws(() => loadCrewTarget(written({ ...documenso.crew, ...change }), {}), message);
  }
  assert.throws(() => loadCrewTarget(written(undefined), {}), /"crew" must be an object/);
});

const base = ["--target", targetFile, "--state", join(root, "state")];

test("reads the options and their defaults", () => {
  const options = parseNightOptions(base);
  assert.ok(options !== "help");
  assert.equal(options.hours, 6);
  assert.equal(options.maxItems, 6);
  assert.equal(options.passMinutes, 15);
  assert.equal(options.cases, undefined);
  const all = parseNightOptions([...base, "--hours", "0.5", "--cases", "a,b-c", "--once"]);
  assert.ok(all !== "help");
  assert.deepEqual([all.hours, all.cases, all.once], [0.5, ["a", "b-c"], true]);
  assert.equal(parseNightOptions(["--help"]), "help");
});

test("refuses a wrong value", () => {
  const file = join(root, "file");
  writeFileSync(file, "");
  const wrong = [
    [],
    ["--target", join(root, "none.json")],
    [...base, "--hours", "0"],
    [...base, "--max-items", "1.5"],
    [...base, "--pass-minutes", "soon"],
    [...base, "--cases", "../a"],
    [...base, "--runs", join(file, "runs")],
    [...base, "--state", "/definitely-elsewhere"],
    [...base, "--customers", root],
    [...base, "--what"],
    [...base, "--no-gate"],
  ];
  for (const argv of wrong) assert.throws(() => parseNightOptions(argv), UsageError, argv.join(" "));
});

test("takes the limits from the environment", () => {
  const defaults = { judgeTimeoutSec: 420, buildTimeoutSec: 900, maxRequests: 80, itemCostCapUsd: 5 };
  assert.deepEqual(readLimits({}), defaults);
  const env = { JUDGE_TIMEOUT: "1", BUILD_TIMEOUT: "2", AGENT_MAX_REQUESTS: "3", ITEM_COST_CAP: "0.5" };
  assert.deepEqual(readLimits(env), {
    judgeTimeoutSec: 1,
    buildTimeoutSec: 2,
    maxRequests: 3,
    itemCostCapUsd: 0.5,
  });
  assert.throws(() => readLimits({ BUILD_TIMEOUT: "x" }), /BUILD_TIMEOUT/);
});
