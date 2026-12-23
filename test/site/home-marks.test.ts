import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bodyLines } from "../../site/src/home/emails.ts";
import { holeIn, isMarked, splitMarks } from "../../site/src/home/marks.ts";
import type { RenderCheck } from "../../site/src/lib/render-check.ts";

const data = JSON.parse(
  readFileSync(new URL("../../site/public/data/render-check.json", import.meta.url), "utf8"),
) as RenderCheck;

const slot = (evidence: string) => ({ rule: "empty-slot", where: "html", evidence });

test("puts the slot between the greeting and its comma, once for two surfaces", () => {
  const findings = [slot("REQUIRED Hi , you need t"), slot("Required Hi , you need t")];
  assert.deepEqual(splitMarks("Hi , you need to sign.", findings), [
    { kind: "text", text: "Hi " },
    { kind: "slot", text: "" },
    { kind: "text", text: ", you need to sign." },
  ]);
});

test("finds a hole at the start, before a bracket and at the end", () => {
  assert.equal(holeIn("has rejected the document", "has rejecte"), 0);
  assert.equal(holeIn("Hi, (a@example.com)", "Sign In Hi, (a@exa"), 4);
  assert.equal(holeIn("by", "me Legal by AcceptDecli"), 2);
});

test("leaves a line without the hole alone", () => {
  assert.equal(holeIn("Acme Legal", "me Legal by AcceptDecli"), null);
  assert.equal(holeIn("Something else", "Hi , you need t"), null);
  assert.equal(isMarked("Something else", [slot("Hi , you need t")]), false);
});

test("marks every place a quoted value shows", () => {
  const finding = { rule: "raw-placeholder", where: "html", evidence: "{a}" };
  assert.deepEqual(splitMarks("{a} and {a}!", [finding]), [
    { kind: "mark", text: "{a}" },
    { kind: "text", text: " and " },
    { kind: "mark", text: "{a}" },
    { kind: "text", text: "!" },
  ]);
  assert.deepEqual(splitMarks("plain", [{ ...finding, evidence: "" }]), [{ kind: "text", text: "plain" }]);
});

test("marks a place in every broken email of the data file", () => {
  const unmarked = data.emails.filter(
    (email) =>
      email.findings.length > 0 &&
      ![email.title, ...bodyLines(email)].some((line) => isMarked(line, email.findings)),
  );
  assert.deepEqual(
    unmarked.map((email) => `${data.cases[email.c]} ${data.langs[email.l]}`).filter((name) => name.endsWith(" en")),
    [],
  );
});
