import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { InMemoryOmegaDurableTaskJournalStore, type OmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import { AgentQuotaError } from "../src/crew/agent-step.ts";
import { judgeItem } from "../src/crew/judge.ts";
import { createCrewAgents } from "../src/crew/omega-agents.ts";
import { runWorkItem } from "../src/crew/work-item-task.ts";
import type { Agent, AgentRequest, AgentResult } from "../src/tools/agent.ts";
import { createFakeCrew, item, type FakeCrew } from "./fakes/fake-crew.ts";

const root = mkdtempSync(join(tmpdir(), "omega-"));
after(() => rmSync(root, { recursive: true, force: true }));

const PROMPT = "SECRET-PROMPT  first line\n  BEGIN DATA\n  second\n";
const TEMPLATE = "packages/email/templates/welcome.tsx";

function result(changes: Partial<AgentResult> = {}): AgentResult {
  const base = { exitCode: 0, timedOut: false, resultFile: null, sessionId: null, costUsd: 0.25 };
  return { ...base, classification: null, quotaExceeded: false, finalText: "Done.", ...changes };
}

function setUp(answer: () => AgentResult = () => result()) {
  const dir = mkdtempSync(join(root, "case-"));
  const promptFile = join(dir, "prompt.txt");
  writeFileSync(promptFile, PROMPT);
  const request: AgentRequest = {
    cwd: dir,
    promptFile,
    mode: "build",
    timeoutSec: 900,
    maxRequests: 5,
    runDir: join(dir, "run"),
  };
  const calls: string[] = [];
  const tool: Agent = {
    async run(asked) {
      calls.push(readFileSync(asked.promptFile, "utf8"));
      return answer();
    },
  };
  const traceFile = join(dir, "trace", "run.json");
  const errors: unknown[] = [];
  const runAs = createCrewAgents(tool, traceFile, (error) => errors.push(error));
  return { dir, request, calls, tool, traceFile, errors, runAs };
}

test("one run is one tool call, with the whole prompt after the instructions", async () => {
  const { request, calls, traceFile, errors, runAs } = setUp();
  const turn = await runAs("builder", request);
  const instructions = "You are the Builder. Do the task below as it is written, and nothing more.";
  assert.deepEqual(calls, [`${instructions}\n\n${PROMPT}`]);
  assert.deepEqual(turn.result, result());
  assert.equal(turn.handoff, null);
  const trace = readFileSync(traceFile, "utf8");
  assert.ok(trace.includes(turn.traceId));
  assert.equal(trace.includes("SECRET-PROMPT"), false);
  assert.deepEqual(errors, []);
});

test("a handoff is reported and not carried out", async () => {
  const { request, calls, runAs } = setUp();
  const handoff = { toAgentId: "builder", reason: "why", payload: { file: "a.ts", line: 1 } };
  const turn = await runAs("judge", request, () => handoff);
  assert.deepEqual(turn.handoff, handoff);
  assert.equal(calls.length, 1);
});

test("an empty final text does not make Omega ask again", async () => {
  for (const finalText of ["", " \n"]) {
    const { request, calls, runAs } = setUp(() => result({ finalText, costUsd: null }));
    const turn = await runAs("reporter", request);
    assert.equal(turn.result.finalText, finalText);
    assert.equal(calls.length, 1);
  }
});

test("an error of the tool passes through unchanged, after one call", async () => {
  for (const error of [new AgentQuotaError("out of quota"), new Error("timeout ETIMEDOUT")]) {
    const { request, calls, runAs } = setUp(() => {
      throw error;
    });
    await assert.rejects(runAs("builder", request), (thrown) => thrown === error);
    assert.equal(calls.length, 1);
  }
});

test("a trace that cannot be written is reported once and does not fail the run", async () => {
  const { dir, request, tool } = setUp();
  const blocker = join(dir, "a-file");
  writeFileSync(blocker, "");
  const errors: unknown[] = [];
  const runAs = createCrewAgents(tool, join(blocker, "run.json"), (error) => errors.push(error));
  assert.equal((await runAs("builder", request)).result.finalText, "Done.");
  assert.equal(errors.length, 1);
  assert.equal(existsSync(join(dir, "trace")), false);
});

function handoffs(crew: FakeCrew): string[] {
  return crew.eventsOf("handoff").map(({ from, to, reason }) => `${from}>${to}: ${reason}`);
}

test("the Judge hands a defect to the Builder and a doubt to the Reporter", async () => {
  for (const [verdict, to] of [
    ["real-defect", "builder"],
    ["needs-person", "reporter"],
    ["guarded-by-caller", null],
    ["deliberate", null],
  ] as const) {
    const crew = createFakeCrew();
    crew.scripts.judge = ({ cwd }) => crew.verdict({ verdict, file: "a.ts", line: 3, reason: "why" }, cwd);
    const { handoff } = await judgeItem(crew.deps, item);
    const expected = to && { toAgentId: to, reason: "why", payload: { file: "a.ts", line: 3 } };
    assert.deepEqual(handoff, expected);
    assert.deepEqual(handoffs(crew), to === null ? [] : [`judge>${to}: why`]);
  }
});

test("a turn that used up the quota stays an AgentQuotaError", async () => {
  const crew = createFakeCrew();
  crew.scripts.judge = () => ({ quotaExceeded: true });
  await assert.rejects(judgeItem(crew.deps, item), AgentQuotaError);
  assert.equal(crew.requests.length, 1);
});

test("an item's handoffs are logged in order and kept, and a replay starts no agent", async () => {
  const crew = createFakeCrew();
  const journal = new InMemoryOmegaDurableTaskJournalStore();
  const rejected = {
    status: "ERROR" as const,
    analysedSha: () => crew.head(),
    conditions: [{ metric: "new_coverage", status: "ERROR", actual: "10", threshold: "80" }],
  };
  crew.sonar.gates = [rejected, { status: "OK", analysedSha: () => crew.head() }];
  assert.equal((await runWorkItem(crew.deps, journal, item)).status, "fixed");
  assert.deepEqual(handoffs(crew), [
    "inspector>judge: finding: empty-slot",
    "judge>builder: No fallback.",
    "builder>gatekeeper: fix committed",
    "gatekeeper>builder: new_coverage is 10 (limit 80)",
    "builder>gatekeeper: repair committed",
    "gatekeeper>reporter: merged",
  ]);
  const [, judged] = crew.eventsOf("handoff");
  assert.equal(judged?.["itemId"], item.id);
  assert.ok(readFileSync(crew.traceFile, "utf8").includes(String(judged?.["traceId"])));
  assert.deepEqual(crew.traceErrors, []);

  const steps = await journal.list({ taskId: item.id, status: "succeeded" });
  const kept = steps.find(({ stepId }) => stepId === "judge")?.result as { handoff: unknown };
  const payload = { file: TEMPLATE, line: 4 };
  assert.deepEqual(kept.handoff, { toAgentId: "builder", reason: "No fallback.", payload });

  const asked = crew.requests.length;
  await runWorkItem(crew.deps, journal, item);
  assert.equal(crew.requests.length, asked);
  assert.equal(handoffs(crew).length, 6);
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

test("replayed steps log no handoff again", async () => {
  const crew = createFakeCrew();
  const journal = new InMemoryOmegaDurableTaskJournalStore();
  await assert.rejects(runWorkItem(crew.deps, dyingAt(journal, "publish"), item), /killed/);
  const before = handoffs(crew);
  await runWorkItem(crew.deps, journal, item);
  assert.deepEqual(handoffs(crew), [...before, "gatekeeper>reporter: merged"]);
});

test("a second attempt is not a new handoff to the Judge, and parking goes to the Reporter", async () => {
  const crew = createFakeCrew();
  const journal = new InMemoryOmegaDurableTaskJournalStore();
  crew.scripts.judge = () => {
    throw new Error("boom");
  };
  await runWorkItem(crew.deps, journal, item);
  await runWorkItem(crew.deps, journal, item);
  assert.deepEqual(handoffs(crew), [
    "inspector>judge: finding: empty-slot",
    "gatekeeper>reporter: failed twice: boom",
  ]);
});

test("the Gatekeeper's verification sends work back with the first line of the problem", async () => {
  const crew = createFakeCrew();
  crew.deps.target.testCommand = `npm test ${"x".repeat(300)}`;
  const run = crew.deps.runTargetCommand;
  let failures = 1;
  crew.deps.runTargetCommand = async (dir, command) => {
    if (command !== crew.deps.target.testCommand || failures === 0) return run(dir, command);
    failures -= 1;
    return { code: 1, output: "a second line" };
  };
  await runWorkItem(crew.deps, new InMemoryOmegaDurableTaskJournalStore(), item);
  const sent = crew.eventsOf("handoff").filter(({ from }) => from === "gatekeeper");
  const problem = `the target's test command fails (\`${crew.deps.target.testCommand}\`):`;
  assert.equal(sent[0]?.["reason"], problem.slice(0, 200));
  assert.equal(sent[0]?.["to"], "builder");
});

test("the trace of an item holds no prompt text", async () => {
  const crew = createFakeCrew();
  mkdirSync(crew.deps.stateDir, { recursive: true });
  await judgeItem(crew.deps, item);
  const trace = readFileSync(crew.traceFile, "utf8");
  assert.equal(trace.includes("BEGIN DATA"), false);
});
