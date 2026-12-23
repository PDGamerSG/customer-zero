import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, parse, relative, resolve, sep } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { pathInside } from "../src/safe-path.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "safe-path-")));
after(() => rmSync(dir, { recursive: true, force: true }));

function folder(name: string): string {
  const path = join(dir, name);
  mkdirSync(path, { recursive: true });
  return path;
}

const root = folder("allowed");
const other = folder("other");
const outsideDir = folder("outside");
const childTmp = folder("tmp");
writeFileSync(join(root, "file"), "");
writeFileSync(join(outsideDir, "file"), "keep");
symlinkSync(outsideDir, join(root, "way-out"));
symlinkSync(join(outsideDir, "absent"), join(root, "dangling"));
symlinkSync(root, join(dir, "allowed-link"));

function refused(path: string, roots = [root]): void {
  assert.throws(
    () => pathInside(path, roots),
    (error: Error) =>
      error.message.includes(`${resolve(path)} is outside the allowed folders`) &&
      error.message.includes(roots.join(", ")),
  );
}

test("pathInside: returns the resolved path inside any root", () => {
  const nested = join(root, "a", "b.json");
  assert.equal(pathInside(relative(process.cwd(), nested), [root]), nested);
  assert.equal(pathInside(join(other, "x"), [root, other]), join(other, "x"));
  assert.equal(pathInside(join(root, "..name"), [root]), join(root, "..name"));
  assert.equal(pathInside(root, [resolve("/")]), root);
});

test("pathInside: accepts the root itself", () => {
  assert.equal(pathInside(`${root}/`, [root]), root);
});

const outside: [string, string][] = [
  ["a .. escape", `${root}${sep}..${sep}secret`],
  ["a sibling with the same prefix", `${root}-more/file`],
  ["the parent", resolve(root, "..")],
  ["a file elsewhere", join(outsideDir, "file")],
  ["a link that points outside", join(root, "way-out", "file")],
  ["a new file behind such a link", join(root, "way-out", "new")],
  ["a dangling link", join(root, "dangling")],
  ["a path behind a dangling link", join(root, "dangling", "new")],
];

for (const [label, path] of outside) {
  test(`pathInside: refuses ${label}`, () => refused(path));
}

test("pathInside: allows a file that does not exist yet in missing folders", () => {
  const path = join(root, "a", "b", "new");
  assert.equal(pathInside(path, [root]), path);
});

test("pathInside: compares real paths and ignores a missing root", () => {
  const linked = join(dir, "allowed-link", "file");
  const file = join(root, "file");
  assert.equal(pathInside(linked, [join(dir, "allowed-link")]), file);
  assert.equal(pathInside(file, [join(dir, "allowed-link")]), file);
  assert.equal(pathInside(file, [join(dir, "absent"), other, root]), file);
  refused(join(dir, "absent", "file"), [join(dir, "absent")]);
});

test("pathInside: refuses a link outside every root, even one that points inside", () => {
  refused(join(dir, "allowed-link", "file"), [other, root]);
});

test("pathInside: refuses an outside path without looking it up", () => {
  // Looking this up would fail with ENOTDIR, which would be kept as the cause.
  assert.throws(
    () => pathInside(join(outsideDir, "file", "child"), [root]),
    (error: Error) => error.cause === undefined,
  );
});

test("pathInside: handles a root that ends with the separator", () => {
  const top = parse(dir).root;
  assert.equal(pathInside(dir, [top]), dir);
  assert.equal(pathInside(top, [top]), top);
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
  ["repo", outsideDir],
  ["out", join(outsideDir, "file")],
  ["out", join(root, "dangling")],
  ["customers", join(outsideDir, "file")],
] as const) {
  test(`the adapter refuses --${name} ${path.slice(dir.length + 1)}`, () => {
    const result = renderCli({ [name]: path });
    assert.equal(result.status, 2, result.stderr);
    const message = `--${name}: ${path} is outside the allowed folders`;
    assert.ok(result.stderr.includes(message), result.stderr);
    assert.equal(readFileSync(join(outsideDir, "file"), "utf8"), "keep");
    assert.equal(existsSync(join(outsideDir, "absent")), false);
    assert.equal(existsSync(join(childTmp, "out.jsonl")), false);
  });
}

// The empty folder is no documenso clone, so an accepted run fails at boot with exit code 1.
test("the adapter accepts allowed paths, TARGET_REPO among them", () => {
  for (const result of [renderCli({}), renderCli({ repo: outsideDir }, outsideDir)]) {
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stderr, /allowed folders/);
  }
});
