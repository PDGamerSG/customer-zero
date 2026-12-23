import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { InMemoryOmegaDurableTaskJournalStore, type OmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import { bootCrew } from "../src/crew/boot.ts";
import { isDecided, runWorkItem, STEP_IDS } from "../src/crew/work-item-task.ts";
import { DriverLockedError } from "../src/tools/driver-lock.ts";
import { createFakeCrew, item, type FakeCrew } from "./fakes/fake-crew.ts";

const LOGGED = ["verdict", "fix-start", "fix-result", "pr-opened", "gate-result", "pr-merged"];

function setUp() {
  return { crew: createFakeCrew(), journal: new InMemoryOmegaDurableTaskJournalStore() };
}

function stepsOf(crew: FakeCrew, kind: string): unknown[] {
  return crew.eventsOf(kind).map((data) => data["stepId"]);
}

function failProof(crew: FakeCrew): void {
  crew.scripts.prove = () => {
    throw new Error("boom");
  };
}

test("an item goes through every step once", async () => {
  const { crew, journal } = setUp();
  assert.equal(await isDecided(journal, item), false);
  const outcome = await runWorkItem(crew.deps, journal, item);
  assert.deepEqual(outcome, {
    status: "fixed",
    prUrl: "https://github.test/owner/name/pull/1",
    mergeSha: "merge-1",
  });
  const kinds = crew.events().map(({ kind }) => kind);
  assert.deepEqual(
    kinds.filter((kind) => LOGGED.includes(kind)),
    LOGGED,
  );
  assert.deepEqual(stepsOf(crew, "step-start"), [...STEP_IDS]);
  assert.deepEqual(stepsOf(crew, "step-done"), [...STEP_IDS]);
  assert.match(String(crew.eventsOf("step-start")[0]?.["epochId"]), /^[0-9a-f]{8}-attempt-1$/);
  assert.equal(await isDecided(journal, item), true);

  const logged = crew.events().length;
  const asked = crew.requests.length;
  assert.deepEqual(await runWorkItem(crew.deps, journal, item), outcome);
  assert.equal(crew.events().length, logged);
  assert.equal(crew.requests.length, asked);
});

test("a changed template is new work", async () => {
  const { crew, journal } = setUp();
  await runWorkItem(crew.deps, journal, item);
  const changed = { ...item, templateHashes: { ...item.templateHashes, "no-name": "hash-new" } };
  assert.equal(await isDecided(journal, changed), false);
  crew.world.broken = true;
  const outcome = await runWorkItem(crew.deps, journal, changed);
  assert.equal(outcome.status, "fixed");
  assert.equal(crew.eventsOf("verdict").length, 2);
});

test("a guarded item ends after the Judge", async () => {
  const { crew, journal } = setUp();
  crew.scripts.judge = ({ cwd }) =>
    crew.verdict({ verdict: "guarded-by-caller", file: "a.ts", line: 1, reason: "why" }, cwd);
  const outcome = await runWorkItem(crew.deps, journal, item);
  assert.deepEqual(outcome, { status: "clean", reason: "guarded-by-caller: why" });
  assert.deepEqual(stepsOf(crew, "step-start"), ["judge"]);
  assert.equal(crew.requests.length, 1);
  assert.equal(crew.deps.ledger.counts("2026-01-01").clean, 2);
  assert.equal(await isDecided(journal, item), true);
});

test("a throwing step fails the attempt and the next call starts another", async () => {
  const { crew, journal } = setUp();
  const prove = crew.scripts.prove;
  failProof(crew);
  const failed = await runWorkItem(crew.deps, journal, item);
  assert.deepEqual(failed, { status: "failed", error: "boom", attempt: 1 });
  assert.equal(await isDecided(journal, item), false);
  crew.scripts.prove = prove;
  assert.equal((await runWorkItem(crew.deps, journal, item)).status, "fixed");
  assert.match(String(crew.eventsOf("step-start").at(-1)?.["epochId"]), /-attempt-2$/);
  assert.equal(crew.eventsOf("step-skipped-already-done").length, 0);
});

test("two failed attempts park the item, once", async () => {
  const { crew, journal } = setUp();
  failProof(crew);
  await runWorkItem(crew.deps, journal, item);
  const parked = { status: "parked", reason: "failed twice: boom" };
  assert.deepEqual(await runWorkItem(crew.deps, journal, item), parked);
  assert.equal(crew.deps.ledger.counts("2026-01-01").parked, 2);
  assert.equal(crew.eventsOf("parked").length, 1);
  assert.equal(await isDecided(journal, item), true);
  const logged = crew.events().length;
  assert.deepEqual(await runWorkItem(crew.deps, journal, item), parked);
  assert.equal(crew.events().length, logged);
});

test("attempts that failed before this call are parked without another one", async () => {
  const { crew, journal } = setUp();
  failProof(crew);
  await runWorkItem(crew.deps, journal, item);
  const asked = crew.requests.length;
  const outcome = await runWorkItem(crew.deps, journal, item, { maxAttempts: 1 });
  assert.deepEqual(outcome, { status: "parked", reason: "failed twice: boom" });
  assert.equal(crew.requests.length, asked);
});

test("the cost cap stops an item before the Builder is asked again", async () => {
  for (const [cap, last] of [
    [0.5, "prove"],
    [1, "fix"],
  ] as const) {
    const { crew, journal } = setUp();
    crew.deps.limits.itemCostCapUsd = cap;
    const outcome = await runWorkItem(crew.deps, journal, item);
    assert.deepEqual(outcome, { status: "parked", reason: "cost cap reached" });
    assert.equal(stepsOf(crew, "step-start").at(-1), last);
    assert.equal(crew.requests.length, cap * 2);
  }
});

/** Dies, as a killed process would, when the step is about to be journaled as finished. */
function dyingAt(journal: OmegaDurableTaskJournalStore, stepId: string): OmegaDurableTaskJournalStore {
  return {
    async save(input) {
      if (input.stepId === stepId && input.status !== "started") throw new Error("killed");
      return journal.save(input);
    },
    get: (key) => journal.get(key),
    list: (filter) => journal.list(filter),
  };
}

test("publishing again after an interruption opens no second pull request", async () => {
  const { crew, journal } = setUp();
  await assert.rejects(runWorkItem(crew.deps, dyingAt(journal, "publish"), item), /killed/);
  assert.equal(crew.github.created, 1);
  assert.equal((await runWorkItem(crew.deps, journal, item)).status, "fixed");
  assert.equal(crew.github.created, 1);
  const published = crew.eventsOf("step-start").filter((data) => data["stepId"] === "publish");
  assert.deepEqual(
    published.map((data) => data["resumed"]),
    [false, true],
  );
  assert.deepEqual(stepsOf(crew, "step-skipped-already-done"), ["judge", "prove", "fix", "verify"]);
});

test("one crew at a time drives a state folder", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "boot-"));
  after(() => rmSync(stateDir, { recursive: true, force: true }));
  const crew = await bootCrew(stateDir);
  await assert.rejects(bootCrew(stateDir), DriverLockedError);
  assert.deepEqual(await crew.journal.list(), []);
  crew.release();
  (await bootCrew(stateDir)).release();
});
