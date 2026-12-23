import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRenderLines, toRenderCheck } from "../../site/scripts/render-check.ts";
import type { Customer } from "../../src/customers.ts";
import type { TargetLine } from "../../src/target.ts";

const fixtureCustomers: Customer[] = [
  { id: "test-empty", kind: "awkward", name: "", note: "Test fixture with no name." },
  { id: "test-hostile", kind: "hostile", name: "test", note: "Test fixture that must stay private." },
];

/** A test fixture render line. */
function fixtureLine(customerId: string, html: string, marker = html): TargetLine {
  return {
    target: "test-target",
    caseId: "test-case",
    template: "test.tsx",
    caller: "test.ts",
    customerId,
    lang: "en",
    templateHash: "test",
    values: { recipientName: "" },
    output: { html, text: "" },
    markerOutput: { html: marker, text: "" },
    sampleDefaults: [],
  };
}

const page = (body: string): string =>
  `<html><head><title>Sign &amp; send</title></head><body>${body}</body></html>`;

test("keeps the hole in a greeting and removes invisible filler", () => {
  const filler = "\u00a0\u200c\u200b\u200d\u200e\u200f\ufeff".repeat(3);
  const family = "\ud83d\udc68\u200d\ud83d\udc69";
  const html = page(`<div>Preview${filler}</div><p>Hi <!-- -->,</p><p>${family}</p>`);
  const marker = html.replace("<!-- -->", "ZQX_recipientName_ZQX");
  const { check, leftOut } = toRenderCheck([fixtureLine("test-empty", html, marker)], fixtureCustomers);
  const [email] = check.emails;
  assert.equal(email?.title, "Sign & send");
  assert.deepEqual(email?.lines, ["Preview", "Hi ,", family]);
  // The checker quotes what surrounds the hole, here the line after it too.
  assert.deepEqual(email?.findings, [
    { rule: "empty-slot", where: "html", evidence: `Hi , ${family}` },
  ]);
  assert.deepEqual(check.totals, { emails: 1, broken: 1, findings: 1, workItems: 1 });
  assert.deepEqual(check.customers, [{ id: "test-empty", name: "", note: "Test fixture with no name." }]);
  assert.equal(leftOut, 0);
});

test("leaves every hostile customer out", () => {
  const lines = [fixtureLine("test-empty", page("<p>Hello</p>")), fixtureLine("test-hostile", page("<p>secret</p>"))];
  const { check, leftOut } = toRenderCheck(lines, fixtureCustomers);
  assert.equal(leftOut, 1);
  assert.equal(check.totals.emails, 1);
  assert.ok(!JSON.stringify(check).includes("secret"));
  assert.ok(!JSON.stringify(check).includes("test-hostile"));
});

test("keeps eight lines of 220 characters without cutting a character", () => {
  const long = `${"a".repeat(219)}\ud83d\ude80`;
  const html = `<p>${long}</p>${"<p>next</p>".repeat(9)}`;
  const [email] = toRenderCheck([fixtureLine("test-empty", html)], fixtureCustomers).check.emails;
  assert.equal(email?.lines.length, 8);
  assert.equal(email?.lines[0], "a".repeat(219));
  assert.equal(email?.title, "");
});

test("a template that failed to render is a finding with no lines", () => {
  const { output, markerOutput, sampleDefaults, ...identity } = fixtureLine("test-empty", "") as Extract<
    TargetLine,
    { output: unknown }
  >;
  const { check } = toRenderCheck([{ ...identity, error: "boom" }], fixtureCustomers);
  assert.deepEqual(check.emails[0]?.lines, []);
  assert.equal(check.emails[0]?.findings[0]?.rule, "render-error");
});

test("refuses unknown customers, empty input and broken lines", () => {
  assert.throws(() => toRenderCheck([fixtureLine("test-unknown", "")], fixtureCustomers), /Unknown customer/);
  assert.throws(() => toRenderCheck([], fixtureCustomers), /exactly one target/);
  assert.throws(() => parseRenderLines("{"), /line 1 is not JSON/);
  assert.throws(() => parseRenderLines("null"), /line 1 is not a render line/);
  const line = JSON.stringify(fixtureLine("test-empty", ""));
  assert.equal(parseRenderLines(`${line}\n\n`).length, 1);
});
