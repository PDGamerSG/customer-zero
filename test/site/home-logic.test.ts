import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  bodyLines,
  DATA_URL,
  findEmail,
  heroCustomers,
  loadRenderCheck,
  REJECTION,
  VERIFICATION,
} from "../../site/src/home/emails.ts";
import { getsRows } from "../../site/src/home/gets-rows.ts";
import { customerLabel, findingSentences, formatCount, languageLabel } from "../../site/src/home/labels.ts";
import { dropLetter, pushLetter, type Letter } from "../../site/src/home/letter-stack.ts";
import { LINKS } from "../../site/src/home/links.ts";
import { shouldSmoothScroll } from "../../site/src/home/smooth-scroll.ts";
import type { RenderCheck } from "../../site/src/lib/render-check.ts";

const data = JSON.parse(
  readFileSync(new URL("../../site/public/data/render-check.json", import.meta.url), "utf8"),
) as RenderCheck;

const answer = (body: unknown, status = 200) => async (url: string) => {
  assert.equal(url, DATA_URL);
  return { ok: status < 400, status, json: async () => body };
};

test("loads the render check and refuses anything else", async () => {
  assert.equal((await loadRenderCheck(answer(data))).target, data.target);
  await assert.rejects(loadRenderCheck(answer(data, 404)), /404/);
  await assert.rejects(loadRenderCheck(answer(null)), /not a render check/);
  await assert.rejects(loadRenderCheck(answer({ totals: {}, cases: [] })), /not a render check/);
});

test("offers the empty name first and leaves the missing one out", () => {
  const ids = heroCustomers(data).map(({ id }) => id);
  assert.equal(ids[0], "no-name");
  assert.ok(!ids.includes("missing-name"));
  assert.equal(ids.length, data.customers.length - 1);
});

test("finds an email and does not repeat its title in the body", () => {
  const email = findEmail(data, VERIFICATION, "no-name");
  assert.ok(email);
  assert.notEqual(bodyLines(email)[0], email.title);
  assert.deepEqual(bodyLines({ ...email, title: "T", lines: ["T", "body"] }), ["body"]);
  assert.deepEqual(bodyLines({ ...email, title: "", lines: ["body"] }), ["body"]);
  assert.equal(findEmail(data, "no-such-case", "no-name"), undefined);
});

test("shows the three broken lines, and leaves out a row that is not there", () => {
  const [rejected, greeting, leak] = getsRows(data);
  assert.equal(rejected?.line, "You have rejected the document {documentName}");
  assert.match(greeting?.line ?? "", /^Hi , /);
  assert.match(leak?.line ?? "", /Lucas Smith/);
  const without = { ...data, cases: data.cases.map((name) => (name === REJECTION ? "other" : name)) };
  assert.equal(getsRows(without).length, 2);
});

test("labels customers, languages, counts and findings", () => {
  const customer = { id: "a", note: "" };
  assert.equal(customerLabel({ ...customer, name: "" }), "No name");
  assert.equal(customerLabel({ ...customer, name: null }), "Name not set");
  assert.equal(customerLabel({ ...customer, name: "Asha" }), "Asha");
  assert.equal(customerLabel(undefined), "Unknown customer");
  assert.equal(languageLabel("de"), "German");
  assert.equal(languageLabel("not a tag"), "not a tag");
  assert.equal(languageLabel(undefined), "Unknown language");
  assert.equal(formatCount(1216), "1,216");
  const rules = ["empty-slot", "sample-default-leak", "raw-placeholder", "value-missing", "value-cut"];
  const all = [...rules, "value-cut-mid-character", "render-error", "brand-new"];
  const findings = all.map((rule) => ({ rule, where: null, evidence: "x" }));
  const sentences = findingSentences([...findings, ...findings]);
  assert.equal(sentences.length, all.length);
  assert.ok(sentences.includes("Failed the check: brand-new"));
});

test("stacks letters, keeping the newest", () => {
  let stack: Letter<string>[] = pushLetter([], "a", "A");
  assert.equal(pushLetter(stack, "a", "A"), stack);
  stack = pushLetter(stack, "b", "B");
  assert.deepEqual(dropLetter(stack, 1).map(({ id }) => id), ["b"]);
  assert.equal(dropLetter(stack, 2).length, 2);
  for (const id of ["c", "d", "e", "f"]) stack = pushLetter(stack, id, id);
  assert.deepEqual(stack.map(({ id }) => id), ["c", "d", "e", "f"]);
});

test("scrolls smoothly only with a fine pointer and no wish for less motion", () => {
  const only = (on: string) => (query: string) => ({ matches: query.includes(on) });
  assert.equal(shouldSmoothScroll(only("nothing")), true);
  assert.equal(shouldSmoothScroll(only("reduced-motion")), false);
  assert.equal(shouldSmoothScroll(only("coarse")), false);
  assert.ok(Object.values(LINKS).every((link) => link.startsWith("https://") || link === "./night.html"));
});
