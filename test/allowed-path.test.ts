import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, parse, sep } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { allowedPath } from "../src/allowed-path.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "allowed-")));
after(() => rmSync(dir, { recursive: true, force: true }));

function folder(name: string): string {
  const path = join(dir, name);
  mkdirSync(path, { recursive: true });
  return path;
}

const root = folder("app");
const outside = folder("outside");
const sibling = folder("app-evil");
const childTmp = folder("tmp");
writeFileSync(join(root, "file"), "");
writeFileSync(join(outside, "file"), "keep");
symlinkSync(outside, join(root, "way-out"));
symlinkSync(join(outside, "absent"), join(root, "dangling"));
symlinkSync(root, join(dir, "app-link"));

function refused(input: string, roots = [root]): void {
  assert.throws(
    () => allowedPath(input, roots),
    (error: Error) => error.message.includes(input) && error.message.includes(roots.join(", ")),
  );
}

test("allows a path inside a root, and the root itself", () => {
  assert.equal(allowedPath(join(root, "file"), [root]), join(root, "file"));
  assert.equal(allowedPath(root, [root]), root);
});

test("refuses a path outside, a `..` escape and a sibling with the same prefix", () => {
  refused(join(outside, "file"));
  assert.throws(() => allowedPath(`${root}${sep}..${sep}outside`, [root]), /not inside/);
  refused(join(sibling, "file"));
});

test("refuses a link that points outside and a dangling link", () => {
  refused(join(root, "way-out", "file"));
  refused(join(root, "way-out", "new"));
  refused(join(root, "dangling"));
  refused(join(root, "dangling", "new"));
});

test("allows a file that does not exist yet in missing folders", () => {
  const path = join(root, "a", "b", "new");
  assert.equal(allowedPath(path, [root]), path);
});

test("compares real paths, ignores a missing root and tries every root", () => {
  const linked = join(dir, "app-link", "file");
  assert.equal(allowedPath(linked, [join(dir, "app-link")]), join(root, "file"));
  assert.equal(allowedPath(linked, [join(dir, "absent"), outside, root]), join(root, "file"));
  refused(join(dir, "absent", "file"), [join(dir, "absent")]);
});

test("handles a root that ends with the separator", () => {
  const top = parse(dir).root;
  assert.equal(allowedPath(dir, [top]), dir);
  assert.equal(allowedPath(top, [top]), top);
});

function fromProject(path: string): string {
  return fileURLToPath(new URL(`../${path}`, import.meta.url));
}

/** The child's temp folder is a subfolder, so the rest of `dir` is outside its roots. */
function renderCli(changes: Record<string, string>, targetRepo?: string) {
  const options = {
    repo: childTmp,
    customers: fromProject("customers/customers.json"),
    langs: "en",
    out: join(childTmp, "out.jsonl"),
    ...changes,
  };
  const args = Object.entries(options).flatMap(([name, value]) => [`--${name}`, value]);
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: childTmp };
  delete env["TARGET_REPO"];
  if (targetRepo) env["TARGET_REPO"] = targetRepo;
  const cli = fromProject("adapters/documenso/render-cli.mjs");
  return spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
}

for (const [name, path] of [
  ["repo", outside],
  ["out", join(outside, "file")],
  ["out", join(root, "dangling")],
  ["customers", join(outside, "file")],
] as const) {
  test(`the adapter refuses --${name} ${path.slice(dir.length + 1)}`, () => {
    const result = renderCli({ [name]: path });
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes(`Path ${path} is not inside an allowed folder`), result.stderr);
    assert.equal(readFileSync(join(outside, "file"), "utf8"), "keep");
    assert.equal(existsSync(join(outside, "absent")), false);
    assert.equal(existsSync(join(childTmp, "out.jsonl")), false);
  });
}

// The empty folder is no documenso clone, so an accepted run fails at boot with exit code 1.
test("the adapter accepts allowed paths, TARGET_REPO among them", () => {
  for (const result of [renderCli({}), renderCli({ repo: outside }, outside)]) {
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stderr, /allowed folder/);
  }
});
