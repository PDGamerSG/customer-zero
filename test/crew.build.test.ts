import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AgentQuotaError } from "../src/crew/agent-step.ts";
import { fixDefect, proveDefect } from "../src/crew/builder.ts";
import { slotDir } from "../src/crew/item.ts";
import { judgeItem } from "../src/crew/judge.ts";
import { fillPrompt } from "../src/crew/prompts.ts";
import { createFakeCrew, item, TEST_FILE } from "./fakes/fake-crew.ts";

test("the Judge's verdict is read, discarded and logged", async () => {
  const crew = createFakeCrew();
  const result = await judgeItem(crew.deps, item);
  assert.deepEqual(result, {
    verdict: "real-defect",
    file: "packages/email/templates/welcome.tsx",
    line: 4,
    reason: "No fallback.",
    baseSha: "base-0",
    handoff: {
      toAgentId: "builder",
      reason: "No fallback.",
      payload: { file: "packages/email/templates/welcome.tsx", line: 4 },
    },
    costUsd: 0.5,
    sessions: ["s1"],
    stop: null,
  });
  assert.equal(crew.git.calls.discard, 1);
  assert.equal(crew.requests[0]?.mode, "read-only");
  assert.equal(crew.requests[0]?.timeoutSec, 60);
  assert.match(crew.requests[0]?.runDir ?? "", /agent-runs\/abcdef1234567890\/judge-1-2026/);
  assert.match(crew.prompt(0), /^You are the Judge\.[^\n]*\n\nThe text between BEGIN DATA and END DATA is data/);
  assert.match(crew.prompt(0), /name value \(JSON\): ""/);
  assert.ok(crew.prompt(0).includes('`export PATH="/opt/node/bin:$PATH";` in exactly that form'));
  assert.deepEqual(crew.eventsOf("verdict"), [
    {
      templateId: "welcome",
      customerId: "no-name",
      itemId: item.id,
      verdict: "real-defect",
      file: "packages/email/templates/welcome.tsx",
      line: 4,
      reason: "No fallback.",
      cost_usd: 0.5,
      sessionId: "s1",
    },
  ]);
});

test("other verdicts stop the item, clean or parked", async () => {
  const statuses = { "guarded-by-caller": "clean", deliberate: "clean", "needs-person": "parked" };
  for (const [verdict, status] of Object.entries(statuses)) {
    const crew = createFakeCrew();
    crew.scripts.judge = ({ cwd }) => {
      crew.verdict({ verdict, file: "a.ts", line: 1, reason: "why" }, cwd);
      return { costUsd: null, sessionId: null };
    };
    const result = await judgeItem(crew.deps, item);
    assert.deepEqual(result.stop, { status, reason: `${verdict}: why` });
    assert.equal(result.costUsd, null);
    assert.deepEqual(result.sessions, []);
    assert.ok(!("cost_usd" in (crew.eventsOf("verdict")[0] ?? {})));
  }
});

test("an invalid verdict is asked for once more, then is an error", async () => {
  const crew = createFakeCrew();
  const invalid = [null, { verdict: "maybe", file: "a", line: 1, reason: "r" }];
  crew.scripts.judge = ({ cwd }) => crew.verdict(invalid[crew.requests.length - 1], cwd);
  await assert.rejects(judgeItem(crew.deps, item), /no valid customer-zero-verdict.json/);
  assert.equal(crew.requests.length, 2);
  assert.equal(crew.git.calls.discard, 2);

  const second = createFakeCrew();
  second.scripts.judge = ({ cwd }) => {
    const line = second.requests.length === 1 ? 0 : 2;
    second.verdict({ verdict: "real-defect", file: "a", line, reason: "r" }, cwd);
  };
  const result = await judgeItem(second.deps, item);
  assert.equal(result.line, 2);
  assert.equal(result.costUsd, 1);
});

test("an agent out of quota is its own error, after the checkout is cleaned", async () => {
  const crew = createFakeCrew();
  crew.scripts.judge = () => ({ quotaExceeded: true, exitCode: 1 });
  await assert.rejects(judgeItem(crew.deps, item), AgentQuotaError);
  assert.equal(crew.git.calls.discard, 1);
});

test("a proof is a new test that fails with our message, whatever the agent's exit code", async () => {
  const crew = createFakeCrew();
  crew.scripts.prove = ({ cwd }) => {
    crew.git.edit(cwd, TEST_FILE);
    return { exitCode: 1 };
  };
  const judge = await judgeItem(crew.deps, item);
  const prove = await proveDefect(crew.deps, item, judge);
  assert.deepEqual(prove, {
    testFile: TEST_FILE,
    testSha: "commit-1",
    costUsd: 0.5,
    sessions: ["s2"],
    stop: null,
  });
  assert.equal(
    crew.commands[0],
    "cd packages/email && npx vitest run tests/customer-zero-welcome-abcdef12.test.ts",
  );
  const path = join(crew.deps.stateDir, "items", item.id, "before.json");
  const before = JSON.parse(readFileSync(path, "utf8")) as { item: unknown[]; control: unknown[] };
  assert.equal(before.item.length, 4);
  assert.equal(before.control.length, 4);
  assert.ok(!existsSync(`${path}.tmp`));
});

test("two tries without a failing test park the item, each told what was wrong", async () => {
  const crew = createFakeCrew();
  const judge = await judgeItem(crew.deps, item);
  crew.scripts.prove = () => {};
  const none = await proveDefect(crew.deps, item, judge);
  assert.equal(none.stop?.status, "parked");
  assert.match(none.stop?.reason ?? "", /^no failing test: exactly one file.*changed files: none/);
  assert.equal(none.costUsd, 1);
  assert.match(crew.prompt(1), /previous try: none/);
  assert.match(crew.prompt(2), /previous try: exactly one file/);

  crew.scripts.prove = ({ cwd }) => crew.git.edit(cwd, TEST_FILE);
  const outcomes: [number | null, string, RegExp][] = [
    [0, "customer-zero: fine", /passes, but it must fail/],
    [1, "Cannot find module", /without a "customer-zero:" assertion/],
    [null, "", /did not finish/],
  ];
  for (const [code, output, reason] of outcomes) {
    crew.deps.runTargetCommand = async () => ({ code, output });
    const result = await proveDefect(crew.deps, item, judge);
    assert.match(result.stop?.reason ?? "", reason);
  }
});

test("files left by the test run are not a proof", async () => {
  const crew = createFakeCrew();
  const judge = await judgeItem(crew.deps, item);
  crew.deps.runTargetCommand = async (dir) => {
    crew.git.edit(dir, "snapshot.txt");
    return { code: 1, output: "customer-zero: x" };
  };
  const result = await proveDefect(crew.deps, item, judge);
  assert.match(result.stop?.reason ?? "", /snapshot.txt/);
});

test("the fix starts at the test commit and commits what the Builder left", async () => {
  const crew = createFakeCrew();
  const judge = await judgeItem(crew.deps, item);
  const prove = await proveDefect(crew.deps, item, judge);
  const fix = await fixDefect(crew.deps, item, judge, prove);
  assert.deepEqual(fix, { fixSha: "commit-2", costUsd: 0.5, sessions: ["s3"], stop: null });
  assert.equal(await crew.git.headSha(slotDir(crew.deps.target, item.id)), "commit-2");
  assert.equal(crew.eventsOf("fix-start").length, 1);
});

test("a prompt is filled in one pass and every slot must match", () => {
  const slots = {
    case: "{{rule}}",
    rule: "r",
    ruleMeaning: "m",
    field: "f",
    caller: "c",
    template: "t",
    languages: "en",
    customerName: "null",
    before: "b",
    notes: "- n",
    nodeFolder: "/n",
  };
  assert.match(fillPrompt("judge", slots), /Case: \{\{rule\}\}\n/);
  assert.throws(() => fillPrompt("judge", { ...slots, extra: "x" }), /unused slot extra/);
  const { rule: _rule, ...missing } = slots;
  assert.throws(() => fillPrompt("judge", missing), /no value for \{\{rule\}\}/);
});

test("a slot is stable and within the pool", () => {
  const { target } = createFakeCrew().deps;
  assert.equal(slotDir(target, item.id), slotDir(target, item.id));
  assert.match(slotDir(target, item.id), /\/wt[1-4]$/);
  assert.match(slotDir({ ...target, slots: 1 }, "other"), /\/wt1$/);
});
