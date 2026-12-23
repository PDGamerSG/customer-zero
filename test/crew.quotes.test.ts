import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceText, quoteChange, viewsOf, withoutPadding } from "../src/crew/quotes.ts";
import type { CaseRender } from "../src/crew/types.ts";

const GROUP = "\u200c\u200b\u200d ";

function render(text: string, html = ""): CaseRender {
  return { caseId: "c", customerId: "u", lang: "en", text, html, findings: [] };
}

test("runs of three or more padding groups are removed", () => {
  assert.equal(withoutPadding(`Open the file ${GROUP.repeat(3)}`), "Open the file");
  assert.equal(withoutPadding("a \u034f\u00a0\ufeff\u00a0\u200b\u00a0b"), "a b");
  assert.deepEqual(viewsOf(render(`a\n${GROUP.repeat(155)}`, `<p>a</p><p>${GROUP.repeat(9)}</p>`)), [
    ["a"],
    ["a"],
  ]);
});

test("long lines of invisible characters are handled", () => {
  assert.equal(withoutPadding(`${GROUP.repeat(5000)}word`), "word");
  const unmatched = `${"\u200b".repeat(100_000)} \u200b.`;
  assert.equal(withoutPadding(unmatched), unmatched);
});

test("joiners inside real text stay", () => {
  for (const name of ["\u0915\u094d\u200d\u0937", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "a \u200d \u200d b"]) {
    assert.equal(withoutPadding(name), name);
  }
});

test("names that differ by one joiner are still different", () => {
  assert.deepEqual(quoteChange(render("Hi ab,"), render("Hi a\u200db,")), {
    before: "Hi ab,",
    after: "Hi a\u200db,",
  });
});

test("evidence loses its padding, a cut-off group at its end included", () => {
  assert.equal(evidenceText(`by ${GROUP.repeat(3)}\u200c\u200b`), "by");
  assert.equal(evidenceText(`by ${GROUP.repeat(2)}`), "by");
  assert.equal(evidenceText("{name}"), "{name}");
});
