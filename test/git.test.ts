import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { createGit } from "../src/tools/git.ts";

// Without the machine's git settings, so the fallback author is what a clean machine gets.
process.env["GIT_CONFIG_GLOBAL"] = "/dev/null";
process.env["GIT_CONFIG_NOSYSTEM"] = "1";

const root = mkdtempSync(join(tmpdir(), "git tools "));
after(() => rmSync(root, { recursive: true, force: true }));

const author = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", [...author, ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function put(dir: string, file: string, text: string): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

function commit(dir: string, file: string, text: string): string {
  put(dir, file, text);
  sh(dir, "add", file);
  sh(dir, "commit", "-q", "-m", file);
  return sh(dir, "rev-parse", "HEAD");
}

function setUp(links = ["node_modules", "packages/app/node_modules"]) {
  const base = mkdtempSync(join(root, "case "));
  const remote = join(base, "remote.git");
  const main = join(base, "main clone");
  sh(base, "init", "-q", "--bare", "-b", "main", remote);
  sh(base, "clone", "-q", remote, main);
  sh(main, "symbolic-ref", "HEAD", "refs/heads/main");
  commit(main, "app.txt", "one\n");
  sh(main, "push", "-q", "origin", "main");
  // No ignore rules on purpose: links must be safe without them.
  for (const link of links) put(main, join(link, "dep.txt"), "dep\n");
  const git = createGit({ repoPath: main, remote: "origin", baseBranch: "main", links });
  return { base, remote, main, git, slot: join(base, "slots", "slot one") };
}

const isLink = (path: string) => lstatSync(path).isSymbolicLink();

test("reads the remote and the base", async () => {
  const { main, git } = setUp();
  const head = sh(main, "rev-parse", "HEAD");
  await git.fetch();
  assert.equal(await git.baseSha(), head);
  assert.equal(await git.remoteSha("main"), head);
  assert.equal(await git.remoteSha("missing"), null);
});

test("checkoutAt makes a clean checkout, again and after half-finished work", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  await git.checkoutAt(slot, "fix/a", base);
  commit(slot, "extra.txt", "committed\n");
  put(slot, "app.txt", "edited\n");
  put(slot, "new/untracked.txt", "x\n");

  await git.checkoutAt(slot, "fix/a", base);

  assert.equal(await git.headSha(slot), base);
  assert.equal(sh(slot, "branch", "--show-current"), "fix/a");
  assert.equal(readFileSync(join(slot, "app.txt"), "utf8"), "one\n");
  assert.equal(existsSync(join(slot, "new")), false);
  assert.equal(existsSync(join(slot, "extra.txt")), false);
  assert.ok(isLink(join(slot, "node_modules")));
  assert.ok(isLink(join(slot, "packages/app/node_modules")));
});

test("checkoutAt gets past lock files left by a killed process", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  const locks = ["index.lock", "HEAD.lock", "refs/heads/fix/a.lock"].map((name) =>
    resolve(slot, sh(slot, "rev-parse", "--git-path", name)),
  );
  for (const lock of locks) put("/", lock, "");

  await git.checkoutAt(slot, "fix/a", base);

  assert.deepEqual(locks.filter((lock) => existsSync(lock)), []);
});

test("checkoutAt takes a branch over from another slot", async () => {
  const { base: folder, main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  const other = join(folder, "slots", "slot two");
  await git.checkoutAt(other, "fix/a", base);
  put("/", resolve(other, sh(other, "rev-parse", "--git-path", "index.lock")), "");

  await git.checkoutAt(slot, "fix/a", base);

  assert.equal(sh(slot, "branch", "--show-current"), "fix/a");
  assert.equal(sh(other, "branch", "--show-current"), "");
});

test("checkoutAt recovers when a worktree folder is gone, even a locked one", async () => {
  const { base: folder, main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  const other = join(folder, "slots", "slot two");
  await git.checkoutAt(other, "fix/a", base);
  sh(main, "worktree", "lock", "--reason", "initializing", other);
  rmSync(other, { recursive: true });
  await git.checkoutAt(slot, "fix/a", base);

  sh(main, "worktree", "lock", slot);
  rmSync(slot, { recursive: true });
  await git.checkoutAt(slot, "fix/a", base);

  assert.equal(await git.headSha(slot), base);
});

test("checkoutAt accepts another spelling of a registered path", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  await git.checkoutAt(realpathSync(slot), "fix/a", base);
  assert.equal(await git.headSha(slot), base);
});

test("checkoutAt refuses a foreign folder, the main clone and the base branch", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  put(slot, "precious.txt", "keep\n");

  await assert.rejects(git.checkoutAt(slot, "fix/a", base), /not a worktree/);
  await assert.rejects(git.checkoutAt(main, "fix/a", base), /main clone/);
  await assert.rejects(git.checkoutAt(`${slot}-2`, "main", base), /base branch/);
  assert.equal(readFileSync(join(slot, "precious.txt"), "utf8"), "keep\n");
});

test("a real folder is never replaced by a link, and a missing source gets none", async () => {
  const { main, slot } = setUp([]);
  const links = ["vendor", "absent"];
  put(main, "vendor/shared.txt", "shared\n");
  const git = createGit({ repoPath: main, remote: "origin", baseBranch: "main", links });
  await git.checkoutAt(slot, "fix/a", sh(main, "rev-parse", "HEAD"));
  rmSync(join(slot, "vendor"));
  put(slot, "vendor/own.txt", "own\n");

  await git.checkoutAt(slot, "fix/a", sh(main, "rev-parse", "HEAD"));

  assert.equal(isLink(join(slot, "vendor")), false);
  assert.ok(existsSync(join(slot, "vendor/own.txt")));
  assert.equal(existsSync(join(slot, "absent")), false);
});

test("changedFiles, discard and commitAll leave the links alone", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  assert.deepEqual(await git.changedFiles(slot, base), []);
  commit(slot, "committed.txt", "c\n");
  put(slot, "app.txt", "edited\n");
  put(slot, "untracked file.txt", "u\n");
  put(slot, "packages/app/code.txt", "p\n");

  assert.deepEqual(await git.changedFiles(slot, base), [
    "app.txt",
    "committed.txt",
    "packages/app/code.txt",
    "untracked file.txt",
  ]);

  await git.discard(slot);
  assert.deepEqual(await git.changedFiles(slot, base), ["committed.txt"]);
  assert.ok(isLink(join(slot, "node_modules")));
  assert.ok(isLink(join(slot, "packages/app/node_modules")));

  put(slot, "packages/app/code.txt", "p\n");
  const head = await git.commitAll(slot, "fix: a thing");
  assert.equal(await git.commitAll(slot, "nothing left"), head);
  assert.equal(sh(slot, "log", "-1", "--format=%s %ae"), "fix: a thing customer-zero@users.noreply.github.com");
  assert.equal(sh(slot, "ls-tree", "-r", "--name-only", "HEAD"), "app.txt\ncommitted.txt\npackages/app/code.txt");
});

test("commitCount counts the commits between two shas", async () => {
  const { main, git, slot } = setUp([]);
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  assert.equal(await git.commitCount(slot, base, base), 0);
  commit(slot, "a.txt", "a\n");
  const head = commit(slot, "b.txt", "b\n");
  assert.equal(await git.commitCount(slot, base, head), 2);
});

test("commit subjects and a file's committed content are read", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  commit(slot, "one.txt", "first\n");
  commit(slot, "two.txt", "second\n");
  put(slot, "one.txt", "not committed\n");
  assert.deepEqual(await git.commitSubjects(slot, base, "HEAD"), ["two.txt", "one.txt"]);
  assert.equal(await git.fileAt(slot, "HEAD", "one.txt"), "first\n");
  assert.equal(await git.fileAt(slot, base, "one.txt"), null);
});

test("commitAll uses the configured author and runs no hooks", async () => {
  const { main, git, slot } = setUp([]);
  sh(main, "config", "user.email", "configured@example.com");
  sh(main, "config", "user.name", "Configured");
  const hook = join(main, ".git", "hooks", "pre-commit");
  put("/", hook, "#!/bin/sh\nexit 1\n");
  chmodSync(hook, 0o755);
  await git.checkoutAt(slot, "fix/a", sh(main, "rev-parse", "HEAD"));
  put(slot, "app.txt", "two\n");

  await git.commitAll(slot, "two");

  assert.equal(sh(slot, "log", "-1", "--format=%ae"), "configured@example.com");
});

test("push can be repeated, follows a rewrite and refuses the base branch", async () => {
  const { main, git, slot } = setUp();
  const base = sh(main, "rev-parse", "HEAD");
  await git.checkoutAt(slot, "fix/a", base);
  put(slot, "a.txt", "first\n");
  const first = await git.commitAll(slot, "first");
  await git.push(slot, "fix/a");
  await git.push(slot, "fix/a");
  assert.equal(await git.remoteSha("fix/a"), first);

  await git.checkoutAt(slot, "fix/a", base);
  put(slot, "a.txt", "second\n");
  const second = await git.commitAll(slot, "second");
  await git.push(slot, "fix/a");
  assert.equal(await git.remoteSha("fix/a"), second);

  await assert.rejects(git.push(slot, "main"), /base branch/);
});

test("updateMain fast-forwards and explains why it cannot", async () => {
  const { base: folder, remote, main, git } = setUp();
  const other = join(folder, "other");
  sh(folder, "clone", "-q", remote, other);
  const next = commit(other, "app.txt", "two\n");
  sh(other, "push", "-q", "origin", "main");

  await git.updateMain();
  await git.updateMain();
  assert.equal(sh(main, "rev-parse", "HEAD"), next);

  put(main, "app.txt", "local\n");
  await assert.rejects(git.updateMain(), /local changes/);
  sh(main, "checkout", "-q", "--force", "-b", "side");
  await assert.rejects(git.updateMain(), /not on the base branch/);
});
