import assert from "node:assert/strict";
import { test } from "node:test";
import { fixDefect, proveDefect } from "../src/crew/builder.ts";
import { judgeItem } from "../src/crew/judge.ts";
import { quoteChange } from "../src/crew/quotes.ts";
import type { CaseRender, ProveResult } from "../src/crew/types.ts";
import { verifyHead } from "../src/crew/verify.ts";
import { createFakeCrew, item, renderAll, TEST_FILE, type FakeCrew } from "./fakes/fake-crew.ts";

type Change = (render: CaseRender) => CaseRender;

async function fixed(crew: FakeCrew): Promise<ProveResult> {
  const judge = await judgeItem(crew.deps, item);
  const prove = await proveDefect(crew.deps, item, judge);
  await fixDefect(crew.deps, item, judge, prove);
  return prove;
}

/** Verifies a fixed checkout whose renders are changed for one customer. */
async function problemWith(customer: string, change: Change): Promise<string> {
  const crew = createFakeCrew();
  const prove = await fixed(crew);
  crew.deps.render = async (input) =>
    renderAll(crew.world, input).map((one) => (one.customerId === customer ? change(one) : one));
  const result = await verifyHead(crew.deps, item, prove);
  return result.ok ? "" : result.problem;
}

test("every check is listed when the head passes", async () => {
  const crew = createFakeCrew();
  const prove = await fixed(crew);
  const result = await verifyHead(crew.deps, item, prove);
  assert.ok(result.ok);
  assert.deepEqual(
    result.checks.map(({ name, result: outcome }) => `${name}: ${outcome}`),
    [
      "Changed files: 1 changed, none protected",
      "Proving test: passed",
      "Awkward customers: no empty-slot left and no new finding in 4 renders",
      'Customer "ordinary": 4 renders as before',
      "Target tests: passed",
    ],
  );
});

test("changed files must be few, allowed and not the test", async () => {
  const cases: [string[], RegExp][] = [
    [[TEST_FILE], /proving test .* was changed/],
    [["packages/lib/a.ts"], /may not change: packages\/lib\/a.ts/],
    [["packages/email/tests/other.test.ts"], /may not change/],
    [Array.from({ length: 26 }, (_, index) => `f${index}`), /files changed, at most 25/],
  ];
  for (const [files, problem] of cases) {
    const crew = createFakeCrew();
    const prove = await fixed(crew);
    crew.deps.git.changedFiles = async () => files;
    const result = await verifyHead(crew.deps, item, prove);
    assert.match(result.ok ? "" : result.problem, problem);
  }
});

test("a failing test or target command is the problem, with its output", async () => {
  for (const [failing, problem] of [
    ["vitest", /the proving test fails[\s\S]*boom/],
    ["npm test", /the target's test command fails[\s\S]*boom/],
  ] as const) {
    const crew = createFakeCrew();
    const prove = await fixed(crew);
    crew.deps.runTargetCommand = async (_dir, command) => ({
      code: command.includes(failing) ? 1 : 0,
      output: "boom",
    });
    const result = await verifyHead(crew.deps, item, prove);
    assert.match(result.ok ? "" : result.problem, problem);
  }
});

test("the awkward customers have no defect left and no new one", async () => {
  const left = { rule: "empty-slot", field: "name", evidence: "Hi ," };
  const fresh = { rule: "raw-placeholder", field: null, evidence: "{x}" };
  assert.match(
    await problemWith("no-name", (one) => ({ ...one, findings: [left] })),
    /empty-slot is still there in welcome for no-name in en: Hi ,/,
  );
  assert.match(
    await problemWith("no-name", (one) => ({ ...one, findings: [fresh] })),
    /new finding raw-placeholder/,
  );
  assert.match(await problemWith("no-name", (one) => ({ ...one, lang: "xx" })), /no longer renders/);
});

test("the ordinary customer's output stays byte for byte", async () => {
  assert.match(
    await problemWith("ordinary", (one) => ({ ...one, text: one.text.replace("Maria", "there") })),
    /welcome for ordinary in en changed.\nbefore: Hi Maria,\nafter: Hi there,/,
  );
  assert.match(
    await problemWith("ordinary", (one) => ({ ...one, html: `${one.html} ` })),
    /markup or spacing of welcome for ordinary/,
  );
  assert.match(await problemWith("ordinary", (one) => ({ ...one, caseId: "other" })), /no longer renders/);
});

test("where ordinary showed the defect, only the lines that held it may change", async () => {
  const raw = { rule: "empty-slot", field: "name", evidence: "{name}" };
  const run = async (afterText: string, findings: CaseRender["findings"] = []) => {
    const crew = createFakeCrew();
    let text = "Open {name}\nBye";
    let found: CaseRender["findings"] = [raw];
    crew.deps.render = async (input) =>
      renderAll(crew.world, input).map((one) =>
        one.customerId === "ordinary"
          ? { ...one, text, html: `<p>${text.replace("\n", "</p><p>")}</p>`, findings: found }
          : one,
      );
    const judge = await judgeItem(crew.deps, item);
    const prove = await proveDefect(crew.deps, item, judge);
    await fixDefect(crew.deps, item, judge, prove);
    text = afterText;
    found = findings;
    const result = await verifyHead(crew.deps, item, prove);
    return result.ok ? "" : result.problem;
  };
  assert.equal(await run("Open Lease.pdf\nBye"), "");
  assert.match(await run("Open Lease.pdf\nGoodbye"), /before: Bye\nafter: Goodbye/);
  assert.match(await run("Open Lease.pdf\nBye\nMore"), /changed/);
  assert.match(await run("Open {name}\nBye", [raw]), /still there in welcome for ordinary/);
});

test("quotes are whole lines, from the html when the text part is the same", () => {
  const render = (text: string, html: string): CaseRender => ({
    caseId: "c",
    customerId: "u",
    lang: "en",
    text,
    html,
    findings: [],
  });
  assert.deepEqual(quoteChange(render("a\n Hi   , ", ""), render("a\nHi there,", "")), {
    before: "Hi ,",
    after: "Hi there,",
  });
  assert.deepEqual(quoteChange(render("a", "<p>one</p>\n<p>two</p>"), render("a", "<p>one</p>")), {
    before: "two",
    after: null,
  });
  const long = `${"x".repeat(199)}🚀`;
  assert.equal(quoteChange(render(long, ""), render("b", ""))?.before, "x".repeat(199));
  assert.equal(quoteChange(render("a", ""), render("a", "")), null);
});
