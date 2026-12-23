import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runNight } from "../src/crew/night-loop.ts";
import { runPass } from "../src/crew/pass.ts";
import { item } from "./fakes/fake-crew.ts";
import { createFakeNight } from "./fakes/fake-night.ts";

const MINUTE = 60_000;

test("an item the app refuses at input is parked without an agent", async () => {
  const { night, crew, full } = createFakeNight({ maxItems: 0 });
  full.cases = ["welcome"];
  full.blocked = ["ordinary"];
  assert.deepEqual(await runPass(night), { decided: 1, rows: [] });
  assert.equal(crew.requests.length, 0);
  const [verdict] = crew.eventsOf("verdict");
  assert.equal(verdict?.["verdict"], "needs-person");
  const reason = "the app's own input rule refuses this customer's real name";
  assert.equal(verdict?.["reason"], reason);
  assert.equal(crew.eventsOf("parked")[0]?.["reason"], reason);
  assert.equal(crew.eventsOf("finding")[0]?.["field"], "name");
});

test("the hostile check logs one cause for each rule and field, not for each language", async () => {
  const { night, crew, full } = createFakeNight({ maxItems: 0 });
  full.cases = ["invite", "welcome"];
  await runPass(night);
  const [checked] = crew.eventsOf("hostile-checked");
  assert.equal(checked?.["blockedAtInput"], 0);
  assert.equal(checked?.["passed"], 0);
  assert.equal(checked?.["heldCauses"], 1);
});

/** Two defects in one email for the same customers. */
function twoDefects() {
  const made = createFakeNight();
  made.full.cases = ["welcome"];
  made.full.extra = { welcome: " undefined" };
  return made;
}

function judgeRuns(events: Record<string, unknown>[]): Map<unknown, number> {
  const runs = new Map<unknown, number>();
  for (const data of events.filter((one) => one["stepId"] === "judge")) {
    runs.set(data["itemId"], (runs.get(data["itemId"]) ?? 0) + 1);
  }
  return runs;
}

test("an item that fails is tried again although its pair is settled by another's merge", async () => {
  const { night, crew } = twoDefects();
  const prove = crew.scripts.prove;
  let proofs = 0;
  crew.scripts.prove = (request) => {
    proofs += 1;
    if (proofs > 1) throw new Error("boom");
    return prove(request);
  };
  assert.equal((await runPass(night)).decided, 1);
  assert.equal(night.queue.all().length, 1);
  assert.equal(night.queue.current(), null);
  assert.equal(night.deps.ledger.isSettled("welcome", "no-name", "welcome-no-name"), true);
  assert.match(String(crew.eventsOf("crew-error")[0]?.["message"]), /boom/);

  assert.equal((await runPass(night)).decided, 1);
  assert.deepEqual(night.queue.all(), []);
  assert.deepEqual([...judgeRuns(crew.eventsOf("step-start")).values()].sort(), [1, 2]);
});

test("an item fixed by another's pull request is settled as fixed", async () => {
  const { night, crew, full } = twoDefects();
  const fix = crew.scripts.fix;
  crew.scripts.fix = (request) => {
    full.extra = {};
    return fix(request);
  };
  assert.equal((await runPass(night)).decided, 1);
  assert.deepEqual(night.queue.all(), []);
  const [skipped] = crew.eventsOf("step-skipped-already-done");
  assert.equal(skipped?.["stepId"], "all");
  assert.equal(skipped?.["fixedBy"], "https://github.test/owner/name/pull/1");
  assert.equal(crew.github.created, 1);
});

test("nothing is settled from a render that is not complete", async () => {
  const { night, crew, full, renderPass } = twoDefects();
  night.renderPass = async (outFile, options) => {
    const result = await renderPass(outFile, options);
    return full.calls.length === 1 ? result : { ...result, lines: result.lines.slice(1) };
  };
  await runPass({ ...night, maxItems: 1 });
  assert.equal(night.queue.all().length, 1);
  assert.equal(crew.eventsOf("step-skipped-already-done").length, 0);

  night.renderPass = async (outFile, options) => {
    if (outFile.endsWith("items.jsonl")) return { ok: false, lines: [], stderr: "secret" };
    return renderPass(outFile, options);
  };
  crew.world.broken = true;
  const [left] = night.queue.all();
  night.queue.done(left?.id ?? "");
  await runPass(night);
  const errors = crew.eventsOf("crew-error").map((data) => String(data["message"]));
  assert.ok(errors.every((message) => !message.includes("secret")), errors.join());
});

test("no item starts after the deadline or outside --cases", async () => {
  const late = createFakeNight();
  late.night.deadline = late.night.deps.now().getTime();
  assert.equal((await runPass(late.night)).decided, 0);
  assert.equal(late.night.queue.all().length, 2);
  const other = createFakeNight({ cases: ["invite"] });
  assert.equal((await runPass(other.night)).decided, 1);
  assert.equal(other.crew.requests.length, 1);
});

test("a failing pass and a failing item do not end the night, and it waits in between", async () => {
  const { night, crew, full } = createFakeNight();
  const slept: number[] = [];
  const { sleep } = night.deps;
  night.deps.sleep = async (ms) => {
    slept.push(ms);
    await sleep(ms);
  };
  full.failure = "secret adapter words";
  night.deadline = night.deps.now().getTime() + 25 * MINUTE;
  const plan = { once: false, passMs: 10 * MINUTE, resumed: false };
  assert.equal((await runNight(night, plan)).reason, "deadline");
  assert.equal(full.calls.length, 3);
  assert.ok(Math.max(...slept) <= 5000);
  assert.equal(slept.reduce((total, ms) => total + ms, 0), 25 * MINUTE);
  const errors = crew.eventsOf("crew-error");
  assert.equal(errors.length, 3);
  assert.match(String(errors[0]?.["message"]), /Rendering failed: the adapter wrote 0 lines/);

  full.failure = null;
  crew.scripts.judge = () => {
    throw new Error("boom");
  };
  night.deadline = night.deps.now().getTime() + MINUTE;
  assert.equal((await runNight(night, { ...plan, once: true })).reason, "once");
  assert.ok(night.queue.all().length > 0);
});

test("an item without customers is raised once, not again in the next pass", async () => {
  const nobody = { customers: [], langs: [], occurrences: [], templateHashes: {} };
  for (const [rule, id, asked] of [
    ["empty-slot", "00000000000000a1", 1],
    ["rejected-at-input", "00000000000000a2", 0],
  ] as const) {
    const { night, crew, full } = createFakeNight();
    full.cases = [];
    crew.scripts.judge = ({ cwd }) =>
      crew.verdict({ verdict: "needs-person", file: "a.ts", line: 1, reason: "unsure" }, cwd);
    const alone = { ...item, ...nobody, id, rule };
    night.queue.add([alone]);
    assert.equal((await runPass(night)).decided, 1);
    night.queue.add([alone]);
    assert.equal((await runPass(night)).decided, 0);
    assert.deepEqual(night.queue.all(), []);
    assert.equal(crew.eventsOf("parked").length, 1);
    assert.equal(crew.requests.length, asked);
    assert.equal(crew.deps.ledger.counts("2026-01-01").parked, 1);
    assert.equal(crew.eventsOf("queue-empty").length, 2);
  }
});

test("a broken catalogue is logged and the pass goes on", async () => {
  const { night, crew } = createFakeNight({ catalogue: "/nowhere/web.po", maxItems: 0 });
  await runPass(night);
  assert.equal(crew.eventsOf("crew-error")[0]?.["where"], "catalogue scan");
  const path = join(night.deps.stateDir, "web.po");
  writeFileSync(path, '#: packages/ui/a.tsx\nmsgid "the \'{name}\' file"\n');
  night.catalogue = path;
  await runPass(night);
  await runPass(night);
  const parked = crew.eventsOf("parked");
  assert.equal(parked.length, 1);
  assert.equal(parked[0]?.["customerId"], "every customer");
});
