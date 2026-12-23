import assert from "node:assert/strict";
import { test } from "node:test";
import { fixDefect, proveDefect } from "../src/crew/builder.ts";
import { gateItem, mergeItem, publishItem, verifyItem } from "../src/crew/gatekeeper.ts";
import { growthProblem } from "../src/crew/grow-only.ts";
import { judgeItem } from "../src/crew/judge.ts";
import type { PublishedItem } from "../src/crew/types.ts";
import { verifyHead } from "../src/crew/verify.ts";
import { createFakeCrew, FIXED_FILE, item, PROOF_TEST, TEST_FILE, type FakeCrew } from "./fakes/fake-crew.ts";

const GROWN = `${PROOF_TEST}test('sender', () => {\n  expect(text, 'customer-zero: sender shown').toContain('Maria');\n});\n`;
const CONDITIONS = "new_coverage is 66.7 (limit 80)";

async function publish(crew: FakeCrew): Promise<PublishedItem> {
  const judge = await judgeItem(crew.deps, item);
  const prove = await proveDefect(crew.deps, item, judge);
  const fix = await fixDefect(crew.deps, item, judge, prove);
  const verify = await verifyItem(crew.deps, item, judge, prove, fix);
  const built = { judge, prove, fix, verify };
  return { ...built, publish: await publishItem(crew.deps, item, built) };
}

const rejected = (crew: FakeCrew) => ({
  status: "ERROR" as const,
  analysedSha: () => crew.head(),
  conditions: [{ metric: "new_coverage", status: "ERROR", actual: "66.7", threshold: "80" }],
});
const accepted = (crew: FakeCrew) => ({ status: "OK" as const, analysedSha: () => crew.head() });

/** A published item whose gate refuses once, and a Builder that leaves `content` as the test. */
async function coverageRound(content: string) {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.sonar.gates = [rejected(crew), accepted(crew)];
  crew.sonar.uncovered = [
    {
      path: FIXED_FILE,
      lines: 0,
      conditions: 1,
      uncovered: [{ line: 56, lineHits: 1, conditions: 2, coveredConditions: 1 }],
    },
  ];
  crew.scripts.repair = ({ cwd }) => crew.git.write(cwd, TEST_FILE, content);
  const gate = await gateItem(crew.deps, item, results);
  return { crew, results, gate };
}

const problemOf = (crew: FakeCrew) => String(crew.eventsOf("fix-result")[1]?.["error"]);

test("a coverage round lets the proving test grow, and the item is merged", async () => {
  const { crew, results, gate } = await coverageRound(GROWN);
  assert.equal(gate.stop, null);
  await mergeItem(crew.deps, item, { ...results, gate });
  assert.equal(crew.eventsOf("pr-merged").length, 1);
  const handoffs = crew.eventsOf("handoff").map(({ from, to, reason }) => `${from} ${to} ${reason}`);
  assert.ok(handoffs.includes(`gatekeeper builder ${CONDITIONS}`));
  const prompt = crew.prompt(3);
  assert.match(prompt, /only because part of the changed code is not run by any test/);
  assert.match(prompt, /welcome\.tsx:56 1 of 2 branches is not run by any test/);
  assert.ok(prompt.includes(TEST_FILE));

  // A restart reads the round from the branch, not from memory.
  assert.ok((await verifyHead({ ...crew.deps }, item, results.prove)).ok);
});

test("a grown test may not lose or change a line, or skip", async () => {
  const cases: [string, RegExp][] = [
    [PROOF_TEST.replace(/  expect.*\n/, ""), /may only grow/],
    [PROOF_TEST.replace("Hi ,", "Hello"), /may only grow/],
    [`${PROOF_TEST}test.skip('x', () => {});\n`, /may not use \.skip\(/],
  ];
  for (const [content, problem] of cases) {
    const { crew, gate } = await coverageRound(content);
    assert.equal(gate.stop?.status, "parked");
    assert.match(problemOf(crew), problem);
  }
});

test("a second try still names the uncovered lines", async () => {
  const { crew } = await coverageRound(PROOF_TEST.replace("Hi ,", "Hello"));
  assert.match(crew.prompt(4), /welcome\.tsx:56[\s\S]*Your last try was refused: the proving test may only grow/);
});

test("a grown test that passes without the fix is refused", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.sonar.gates = [rejected(crew)];
  crew.scripts.repair = ({ cwd }) => crew.git.write(cwd, TEST_FILE, GROWN);
  crew.deps.runTargetCommand = async () => ({ code: 0, output: "ok" });
  await gateItem(crew.deps, item, results);
  assert.match(problemOf(crew), /no longer fails without the fix/);
});

const ISSUE = { rule: "ts:S1", severity: "MAJOR", file: FIXED_FILE, line: 3, message: "tidy" };

test("a gate that fails for coverage only is a coverage round, even with an issue listed", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  crew.sonar.gates = [rejected(crew), accepted(crew)];
  crew.sonar.issues = [ISSUE];
  crew.scripts.repair = ({ cwd }) => crew.git.write(cwd, TEST_FILE, GROWN);
  const gate = await gateItem(crew.deps, item, results);
  assert.equal(gate.stop, null);
  assert.match(crew.prompt(3), /only because part of the changed code is not run by any test/);
  assert.match(crew.prompt(3), /ts:S1: tidy/);
});

test("with a failed condition that is not coverage, the test may not change", async () => {
  const crew = createFakeCrew();
  const results = await publish(crew);
  const failed = rejected(crew);
  const other = { metric: "new_violations", status: "ERROR", actual: "1", threshold: "0" };
  crew.sonar.gates = [{ ...failed, conditions: [...failed.conditions, other] }];
  crew.sonar.issues = [ISSUE];
  crew.sonar.prUncovered = async () => {
    throw new Error("no answer");
  };
  crew.scripts.repair = ({ cwd }) => crew.git.write(cwd, TEST_FILE, GROWN);
  const gate = await gateItem(crew.deps, item, results);
  assert.equal(gate.stop?.status, "parked");
  assert.match(problemOf(crew), /proving test .* was changed/);
  assert.match(crew.prompt(3), /This is a second try/);
  assert.match(crew.prompt(3), /- a branch of the changed code is not run by any test/);
});

test("an added line may not hold a word that switches the test off", () => {
  const cases: [string, string][] = [
    ["/* off", "/*"],
    ["off */", "*/"],
    ["process.exit(0);", "process.exit"],
    ["test.skipIf(true)('x', fn);", "skipIf"],
    ["test.runIf(false)('x', fn);", "runIf"],
    ["vi.doMock('./a');", "doMock"],
    ["if (false) {", "if (false"],
    ["if(false) {", "if(false"],
    ["expect = () => ({});", "expect ="],
    ["expect=noop;", "expect="],
    ["test.skip ('x', fn);", ".skip("],
    ["test.only  ('x', fn);", ".only("],
    ["test.todo\t('x');", ".todo("],
  ];
  for (const [line, word] of cases) {
    const problem = `the proving test may not use ${word}: take out the added line that holds it`;
    assert.equal(growthProblem("a", `a\n${line}`), problem, line);
  }
});

test("a proving test whose versions cannot be read is refused", async () => {
  const cases: [string, RegExp][] = [
    ["first", /the first version of the proving test could not be read/],
    ["grown", /the grown proving test could not be read/],
  ];
  for (const [unread, problem] of cases) {
    const crew = createFakeCrew();
    const results = await publish(crew);
    crew.sonar.gates = [rejected(crew)];
    crew.scripts.repair = ({ cwd }) => crew.git.write(cwd, TEST_FILE, GROWN);
    const fileAt = crew.git.fileAt.bind(crew.git);
    crew.deps.git.fileAt = async (dir, sha, path) =>
      (sha === "HEAD") === (unread === "grown") ? null : fileAt(dir, sha, path);
    await gateItem(crew.deps, item, results);
    assert.match(problemOf(crew), problem);
  }
});

test("lines may be added anywhere, compared without trailing spaces", () => {
  assert.equal(growthProblem("a\nb\n", "x\na  \ny\nb\n"), null);
  assert.match(growthProblem("a\nb", "b\na") ?? "", /may only grow/);
  for (const word of [".only(", ".todo(", "vi.mock("]) {
    assert.ok(growthProblem("a", `a\n${word}`)?.includes(word));
  }
});
