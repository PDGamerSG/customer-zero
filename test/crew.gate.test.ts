import assert from "node:assert/strict";
import { test } from "node:test";
import { fixDefect, proveDefect } from "../src/crew/builder.ts";
import {
  finishStopped,
  gateItem,
  mergeItem,
  publishItem,
  verifyItem,
} from "../src/crew/gatekeeper.ts";
import { judgeItem } from "../src/crew/judge.ts";
import type { BuiltItem, PublishedItem } from "../src/crew/types.ts";
import { createFakeCrew, FIXED_FILE, item, type FakeCrew } from "./fakes/fake-crew.ts";

async function build(crew: FakeCrew): Promise<BuiltItem> {
  const judge = await judgeItem(crew.deps, item);
  const prove = await proveDefect(crew.deps, item, judge);
  const fix = await fixDefect(crew.deps, item, judge, prove);
  const verify = await verifyItem(crew.deps, item, judge, prove, fix);
  return { judge, prove, fix, verify };
}

async function publish(crew: FakeCrew): Promise<PublishedItem> {
  const built = await build(crew);
  return { ...built, publish: await publishItem(crew.deps, item, built) };
}

const rejected = (crew: FakeCrew) => ({
  status: "ERROR" as const,
  analysedSha: () => crew.head(),
  conditions: [
    { metric: "new_coverage", status: "ERROR", actual: "10", threshold: "80" },
    { metric: "new_bugs", status: "OK", actual: "0", threshold: "0" },
  ],
});
const accepted = (crew: FakeCrew) => ({ status: "OK" as const, analysedSha: () => crew.head() });
const CONDITIONS = "new_coverage is 10 (limit 80)";

test("a passing fix is verified, published once, gated and merged once", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  assert.equal(results.verify.ok, true);
  assert.equal(results.verify.before, "Hi ,");
  assert.equal(results.verify.after, "Hi there,");
  assert.deepEqual(crew.eventsOf("fix-result")[0], {
    templateId: "welcome",
    customerId: "no-name",
    itemId: item.id,
    ok: true,
    before: "Hi ,",
    after: "Hi there,",
    cost_usd: 1,
  });
  assert.equal((await publishItem(crew.deps, item, results)).prNumber, 1);
  assert.equal(crew.github.created, 1);
  assert.equal(crew.github.pullRequests[0]?.title, "fix: empty slot in welcome");
  assert.match(crew.github.pullRequests[0]?.body ?? "", /waiting at commit commit-2/);

  const gate = await gateItem(crew.deps, item, results);
  assert.deepEqual(gate, { headSha: "commit-2", gate: "passed", costUsd: null, sessions: [], stop: null });
  assert.match(
    crew.github.pullRequests[0]?.body ?? "",
    /passed, no new issues on this pull request, at commit commit-2/,
  );

  const gated = { ...results, gate };
  const merged = await mergeItem(crew.deps, item, gated);
  assert.deepEqual(await mergeItem(crew.deps, item, gated), merged);
  assert.equal(crew.github.calls.merge, 1);
  assert.equal(merged.mergeSha, "merge-1");
  assert.equal(crew.eventsOf("pr-merged").length, 1);
  assert.ok(crew.deps.ledger.isSettled("welcome", "no-name", "hash-empty"));
  assert.ok(crew.deps.ledger.isSettled("welcome", "missing-name", "hash-null"));
  assert.equal(crew.deps.ledger.counts("2026-01-01").fixed, 2);
});

test("a merged pull request at another head does not stand for a new fix", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  await crew.github.merge(1, results.publish.headSha);
  const next = { ...results, verify: { ...results.verify, headSha: "commit-9" } };
  assert.equal((await publishItem(crew.deps, item, next)).prNumber, 2);
});

test("a fix that never passes parks the item after two repairs", async () => {
  const crew = createFakeCrew();
  crew.scripts.fix = () => ({ costUsd: null, sessionId: null });
  crew.scripts.repair = () => ({ costUsd: null, sessionId: null });
  const judge = await judgeItem(crew.deps, item);
  const prove = await proveDefect(crew.deps, item, judge);
  const fix = await fixDefect(crew.deps, item, judge, prove);
  const verify = await verifyItem(crew.deps, item, judge, prove, fix);
  assert.equal(verify.ok, false);
  assert.equal(verify.repairs, 2);
  assert.equal(verify.costUsd, null);
  assert.deepEqual(verify.stop, {
    status: "parked",
    reason: "fix did not pass: no file was changed, so nothing is fixed",
  });
  const [result] = crew.eventsOf("fix-result");
  assert.equal(result?.["ok"], false);
  assert.equal(result?.["cost_usd"], 0.5);
  assert.equal(crew.requests.length, 5);
});

test("a gate that is not required is logged as skipped, and the item is parked, not merged", async () => {
  const crew = createFakeCrew();
  crew.deps.target.gate.required = false;
  const results = await publish(crew);
  const gate = await gateItem(crew.deps, item, results);
  assert.equal(gate.gate, "waiting");
  assert.deepEqual(gate.stop, { status: "parked", reason: "gate-not-asked" });
  assert.equal(crew.github.calls.merge, 0);
  assert.equal(crew.sonar.calls.prGateStatus, 0);
  assert.deepEqual(crew.eventsOf("gate-result")[0], {
    templateId: "welcome",
    customerId: "no-name",
    itemId: item.id,
    commitSha: "commit-2",
    passed: false,
    skipped: true,
    detail: "skipped (not required)",
  });
  assert.match(crew.github.pullRequests[0]?.body ?? "", /waiting at commit commit-2/);
});

test("a stale analysis is waited out, and one that never comes parks the item", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  const stale = { status: "OK" as const, analysedSha: "old" };
  crew.sonar.gates = [{ status: "NONE" }, stale, accepted(crew)];
  assert.equal((await gateItem(crew.deps, item, results)).stop, null);
  assert.equal(crew.sonar.calls.prGateStatus, 3);

  crew.sonar.gates = [stale];
  const never = await gateItem(crew.deps, item, results);
  assert.deepEqual(never.stop, { status: "parked", reason: "gate-not-computed" });
});

test("checks that never finish, or a closed pull request, park the item", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.github.checkStates = ["pending"];
  const pending = await gateItem(crew.deps, item, results);
  assert.deepEqual(pending.stop, { status: "parked", reason: "checks-not-finished" });

  Object.assign(crew.github.pullRequests[0] ?? {}, { state: "CLOSED" });
  const closed = await gateItem(crew.deps, item, results);
  assert.deepEqual(closed.stop, { status: "parked", reason: "pull-request-closed" });
});

test("a rejected gate is repaired, pushed and waited for again", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.sonar.gates = [rejected(crew), accepted(crew)];
  crew.sonar.issues = [{ rule: "ts:S1", severity: "MAJOR", file: FIXED_FILE, line: 3, message: "tidy" }];
  const gate = await gateItem(crew.deps, item, results);
  assert.deepEqual(gate, {
    headSha: "commit-3",
    gate: "passed",
    costUsd: 0.5,
    sessions: ["s4"],
    stop: null,
  });
  assert.equal(crew.head(), "commit-3");
  assert.match(crew.prompt(3), /new_coverage is 10 \(limit 80\)\n- .*welcome.tsx:3 ts:S1: tidy/);
  assert.equal(crew.eventsOf("gate-result")[0]?.["detail"], CONDITIONS);
  assert.equal(crew.eventsOf("fix-result")[1]?.["cost_usd"], 0.5);
  assert.match(crew.github.pullRequests[0]?.body ?? "", /passed, no new issues on this pull request, at commit commit-3[\s\S]*\$2\.0000/);
});

test("two repair rounds are the limit, also across a restart", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.sonar.gates = [rejected(crew)];
  let repairs = 0;
  crew.scripts.repair = ({ cwd }) => {
    repairs += 1;
    crew.git.edit(cwd, FIXED_FILE);
  };
  // The first try dies after one repair was pushed.
  const prIssues = crew.sonar.prIssues;
  crew.sonar.prIssues = async (number) => {
    if (repairs === 1) throw new Error("killed");
    return prIssues(number);
  };
  await assert.rejects(gateItem(crew.deps, item, results), /killed/);
  crew.sonar.prIssues = prIssues;
  const gate = await gateItem(crew.deps, item, results);
  assert.equal(repairs, 2);
  assert.deepEqual(gate.stop, { status: "parked", reason: `gate rejected: ${CONDITIONS}` });
  assert.equal(gate.headSha, "commit-4");

  const again = await gateItem(crew.deps, item, results);
  assert.equal(repairs, 2);
  assert.equal(again.stop?.reason, `gate rejected: ${CONDITIONS}`);
});

test("failed CI is repaired like a rejection, and a repair that does not verify parks", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.github.checkStates = ["failed"];
  crew.scripts.repair = () => {
    crew.world.broken = true;
  };
  const gate = await gateItem(crew.deps, item, results);
  assert.deepEqual(gate.stop, {
    status: "parked",
    reason: "gate rejected: the pull request's own tests failed in CI",
  });
  assert.equal(gate.headSha, "commit-2");
  assert.equal(crew.head(), "commit-2");
  assert.equal(crew.eventsOf("fix-result")[1]?.["ok"], false);
});

test("a stopped item is settled for every customer and a parked one is commented once", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  const stop = { status: "parked", reason: "gate-not-computed" } as const;
  await finishStopped(crew.deps, item, stop, results.publish.prUrl);
  await finishStopped(crew.deps, item, stop, results.publish.prUrl);
  assert.deepEqual(crew.github.pullRequests[0]?.comments, ["gate-not-computed"]);
  assert.equal(crew.deps.ledger.counts("2026-01-01").parked, 2);
  assert.equal(crew.eventsOf("parked")[0]?.["reason"], "gate-not-computed");

  const clean = createFakeCrew();
  await finishStopped(clean.deps, item, { status: "clean", reason: "deliberate: x" }, null);
  assert.equal(clean.deps.ledger.counts("2026-01-01").clean, 2);
  await finishStopped(clean.deps, item, stop, null);
  assert.equal(clean.github.calls.comment, 0);
});
