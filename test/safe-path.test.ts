import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathInside } from "../src/safe-path.ts";

const root = resolve("allowed");
const other = resolve("other");

test("pathInside: returns the resolved path inside any root", () => {
  assert.equal(pathInside("allowed/a/b.json", [root]), join(root, "a", "b.json"));
  assert.equal(pathInside(join(other, "x"), [root, other]), join(other, "x"));
  assert.equal(pathInside(join(root, "..name"), [root]), join(root, "..name"));
  assert.equal(pathInside(root, [resolve("/")]), root);
});

test("pathInside: accepts the root itself", () => {
  assert.equal(pathInside(`${root}/`, [root]), root);
});

const outside: [string, string][] = [
  ["a .. escape", `${root}/../secret`],
  ["a sibling with the same prefix", `${root}-more/file`],
  ["the parent", resolve(root, "..")],
];

for (const [label, path] of outside) {
  test(`pathInside: refuses ${label}`, () => {
    assert.throws(() => pathInside(path, [root]), /outside the allowed folders/);
  });
}
