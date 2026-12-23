import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCustomers } from "../src/customers.ts";

const dir = mkdtempSync(join(tmpdir(), "customers-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const control = { id: "ordinary", kind: "awkward", name: "Maria Garcia", note: "Control." };

function fileWith(content: string): string {
  const path = join(dir, "customers.json");
  writeFileSync(path, content);
  return path;
}

test("loads the project's customer list", () => {
  const path = fileURLToPath(new URL("../customers/customers.json", import.meta.url));
  const customers = loadCustomers(path);
  const names = new Map(customers.map(({ id, name }) => [id, name]));
  assert.deepEqual(
    [...names.keys()],
    [
      "no-name",
      "missing-name",
      "one-name",
      "long-name",
      "hindi",
      "tamil",
      "emoji",
      "hindi-joiner",
      "emoji-family",
      "ordinary",
      "hostile-link",
      "hostile-domain",
      "hostile-direction",
      "hostile-markup",
      "hostile-oversize",
    ],
  );
  const hostile = customers.filter(({ kind }) => kind === "hostile");
  assert.ok(hostile.every(({ id }) => id.startsWith("hostile-")));
  assert.equal(hostile.length, 5);
  assert.ok(names.get("hindi-joiner")?.includes("\u200d"));
  const family = "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67";
  assert.equal(names.get("emoji-family"), `Asha ${family}`);
  assert.equal(names.get("hostile-oversize"), `${"abcdefghij".repeat(30)}${family}`);
  assert.equal(names.get("hostile-direction"), "Asha\u202eabc\u2066");
  assert.equal(names.get("no-name"), "");
  assert.equal(names.get("missing-name"), null);
  assert.equal(names.get("long-name")?.length, 60);
  assert.equal(names.get("ordinary"), "Maria Garcia");
});

const rejected: [string, unknown, RegExp][] = [
  ["a non-list", {}, /must hold a list/],
  ["a non-object entry", [null], /index 0 is not an object/],
  ["a missing id", [{ ...control, id: "" }], /has no id/],
  ["an unknown kind", [{ ...control, kind: "odd" }], /unknown kind: odd/],
  ["a numeric name", [{ ...control, name: 4 }], /string or null/],
  ["a missing note", [{ ...control, note: undefined }], /has no note/],
  ["a duplicate id", [control, control], /Duplicate customer id: ordinary/],
  ["a missing control", [{ ...control, id: "other" }], /missing the "ordinary" control/],
];

for (const [label, content, message] of rejected) {
  test(`rejects ${label}`, () => {
    assert.throws(() => loadCustomers(fileWith(JSON.stringify(content))), message);
  });
}

test("rejects broken JSON and an absent file", () => {
  assert.throws(() => loadCustomers(fileWith("[")), /Cannot read customer file/);
  assert.throws(() => loadCustomers(join(dir, "absent.json")), /Cannot read customer file/);
});
