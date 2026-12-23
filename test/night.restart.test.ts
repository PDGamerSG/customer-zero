import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createQueue } from "../src/crew/queue.ts";
import { readRunLog } from "../src/runlog.ts";
import { setUpNight, type RestartConfig } from "./fixtures/night-restart.ts";

const root = mkdtempSync(join(tmpdir(), "restart-"));
after(() => rmSync(root, { recursive: true, force: true }));

const child = join(import.meta.dirname, "fixtures/night-restart.ts");

/** Starts a night, kills it during the given item, and starts it again to its end. */
async function cutAndRestart(args: string[], killAt: number, extra: Record<string, string> = {}) {
  const config: RestartConfig = { dir: mkdtempSync(join(root, "case-")), args, extra };
  const first = spawnSync(process.execPath, [child, JSON.stringify(config), String(killAt)], {
    env: { ...process.env, TMPDIR: root },
    timeout: 60_000,
  });
  assert.equal(first.signal, "SIGKILL", String(first.stderr));
  const state = join(config.dir, "state");
  const cut = createQueue(join(state, "queue.json")).current();
  assert.ok(cut, "killed during an item");
  assert.equal(await setUpNight(config).run(), 0);

  const [runId = ""] = readdirSync(join(config.dir, "runs"));
  const { events } = readRunLog(join(config.dir, "runs", runId, "night.jsonl"));
  const dataOf = (kind: string) =>
    events.filter((event) => event.kind === kind).map(({ data }) => data as Record<string, unknown>);
  const judged = new Set(dataOf("step-start").filter((one) => one["stepId"] === "judge").map((one) => one["itemId"]));
  const left = createQueue(join(state, "queue.json")).all().map(({ id }) => id);
  return { state, cut: cut.id, judged, left, dataOf };
}

test("--once --max-items 1, killed during the item: it is finished, and the run ends", async () => {
  const night = await cutAndRestart(["--once", "--max-items", "1"], 1);
  assert.deepEqual([...night.judged], [night.cut]);
  assert.equal(night.left.length, 1);
  assert.equal(night.left.includes(night.cut), false);
  assert.equal(night.dataOf("hostile-checked").length, 1);
  assert.deepEqual(night.dataOf("run-end"), [{ reason: "once" }]);
  assert.equal(existsSync(join(night.state, "pass.json")), false);
});

test("--once --max-items 2, killed during the second item: no third is started", async () => {
  const night = await cutAndRestart(["--once", "--max-items", "2"], 2, { welcome: " undefined" });
  assert.equal(night.judged.size, 2);
  assert.ok(night.judged.has(night.cut));
  assert.equal(night.left.includes(night.cut), false);
  assert.equal(night.left.some((id) => night.judged.has(id)), false);
  assert.equal(night.left.length, 1);
  assert.equal(night.dataOf("hostile-checked").length, 1);
  assert.deepEqual(night.dataOf("run-end"), [{ reason: "once" }]);
});

test("without --once a restart goes on with further passes", async () => {
  const night = await cutAndRestart(["--hours", "0.5", "--max-items", "1"], 1);
  assert.equal(night.judged.size, 2);
  assert.ok(night.dataOf("hostile-checked").length > 2);
  assert.deepEqual(night.dataOf("run-end"), [{ reason: "deadline" }]);
});
