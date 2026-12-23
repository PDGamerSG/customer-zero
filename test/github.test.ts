import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CommandRunner } from "../src/tools/command.ts";
import { createGitHub } from "../src/tools/github.ts";

const open = {
  number: 7,
  url: "https://github.test/o/r/pull/7",
  state: "OPEN",
  headRefOid: "abc",
  mergeCommit: null,
};
const merged = { ...open, state: "MERGED", mergeCommit: { oid: "def" } };
const closed = { ...open, number: 6, state: "CLOSED" };
const input = { branch: "fix/a", title: "A fix", body: "why\n$(rm -rf /)", headSha: "abc" };

type Call = { args: string[]; body: string | null };

/** Answers each `gh` call with the next reply: a string as is, anything else as JSON. */
function setUp(...replies: unknown[]) {
  const calls: Call[] = [];
  const run: CommandRunner = async (file, args) => {
    assert.equal(file, "gh");
    assert.equal(args[args.indexOf("--repo") + 1], "o/r");
    const at = args.indexOf("--body-file");
    calls.push({ args, body: at < 0 ? null : readFileSync(args[at + 1] ?? "", "utf8") });
    assert.ok(replies.length > 0, `unexpected call: ${args.join(" ")}`);
    const reply = replies.shift();
    const stdout = typeof reply === "string" ? reply : JSON.stringify(reply);
    return { code: 0, stdout, stderr: "", timedOut: false };
  };
  const github = createGitHub({ repo: "o/r", baseBranch: "main", checkName: "check", run, mergeDelayMs: 0 });
  const commands = () => calls.map(({ args }) => args[1]);
  return { github, calls, commands };
}

test("refuses a repository that is not owner/name", () => {
  for (const repo of ["repo", "a/b/c", "o/r --x", ""]) {
    assert.throws(() => createGitHub({ repo, baseBranch: "main", checkName: "check" }), /owner\/name/);
  }
});

test("finds an open pull request first, then a merged one, never a closed one", async () => {
  const { github, calls } = setUp([closed, merged, open], [closed, merged], [closed]);
  assert.equal((await github.findPullRequest("fix/a"))?.state, "OPEN");
  assert.deepEqual(await github.findPullRequest("fix/a"), {
    number: 7,
    url: open.url,
    state: "MERGED",
    headSha: "abc",
    mergeSha: "def",
  });
  assert.equal(await github.findPullRequest("fix/a"), null);
  assert.deepEqual(calls[0]?.args.slice(4, 10), ["--head", "fix/a", "--base", "main", "--state", "all"]);
});

test("updates an open pull request and leaves a merged one as is", async () => {
  const { github, calls, commands } = setUp([open], "", [merged]);
  assert.equal((await github.ensurePullRequest(input)).number, 7);
  assert.equal(calls[1]?.body, input.body);
  assert.equal((await github.ensurePullRequest(input)).state, "MERGED");
  assert.deepEqual(commands(), ["list", "edit", "list"]);
});

test("takes the newest merged one, and only a merged one at this head stands for the input", async () => {
  const newer = { ...merged, number: 9, headRefOid: "zzz" };
  const found = setUp([merged, newer]);
  assert.equal((await found.github.findPullRequest("fix/a"))?.number, 9);

  const { github, commands } = setUp([newer], `${open.url}\n`, open);
  assert.equal((await github.ensurePullRequest(input)).number, 7);
  assert.deepEqual(commands(), ["list", "create", "view"]);
});

test("creates a pull request only when there is none", async () => {
  const { github, calls, commands } = setUp([closed], `${open.url}\n`, open);
  assert.equal((await github.ensurePullRequest(input)).number, 7);
  assert.deepEqual(commands(), ["list", "create", "view"]);
  assert.equal(calls[1]?.body, input.body);
  assert.ok(!calls[1]?.args.includes(input.body));
  assert.ok(calls[2]?.args.includes(open.url));
});

test("reads the state of the named check only, taking the latest run", async () => {
  const run = (status: string, conclusion: string, startedAt: string, name = "check") => ({
    name,
    status,
    conclusion,
    startedAt,
  });
  const cases: [unknown, string][] = [
    [null, "pending"],
    [[run("COMPLETED", "SUCCESS", "2026-01-01T00:00:00Z", "other")], "pending"],
    [[run("IN_PROGRESS", "", "2026-01-01T00:00:00Z")], "pending"],
    [[{ context: "legacy", state: "FAILURE" }, run("COMPLETED", "SUCCESS", "2026-01-01T00:00:00Z")], "passed"],
    [[run("COMPLETED", "CANCELLED", "2026-01-01T00:00:00Z")], "failed"],
    [
      [
        run("COMPLETED", "SUCCESS", "2026-01-02T00:00:00Z"),
        run("COMPLETED", "FAILURE", "2026-01-01T00:00:00Z"),
      ],
      "passed",
    ],
  ];
  for (const [statusCheckRollup, expected] of cases) {
    const { github } = setUp({ statusCheckRollup });
    assert.equal(await github.checks(7), expected);
  }
});

test("merges at the given head and waits for the merge commit", async () => {
  const { github, calls, commands } = setUp(open, "", open, merged);
  assert.equal((await github.merge(7, "abc")).mergeSha, "def");
  assert.deepEqual(commands(), ["view", "merge", "view", "view"]);
  assert.deepEqual(calls[1]?.args.slice(4), ["7", "--squash", "--match-head-commit", "abc"]);
});

test("does not merge twice, and gives up when the merge never shows", async () => {
  const done = setUp(merged);
  assert.equal((await done.github.merge(7, "abc")).mergeSha, "def");
  assert.deepEqual(done.commands(), ["view"]);

  const stuck = setUp(open, "", open, open, open, open, open);
  await assert.rejects(stuck.github.merge(7, "abc"), /does not show as merged/);
});

test("posts a comment once", async () => {
  const { github, calls, commands } = setUp({ comments: [] }, "", { comments: [{ body: "a\r\nb" }] });
  await github.comment(7, "a\nb");
  await github.comment(7, "a\nb");
  assert.equal(calls[1]?.body, "a\nb");
  assert.deepEqual(commands(), ["view", "comment", "view"]);
});

test("passes on a gh failure", async () => {
  const run: CommandRunner = async () => ({ code: 1, stdout: "", stderr: "not logged in", timedOut: false });
  const github = createGitHub({ repo: "o/r", baseBranch: "main", checkName: "check", run });
  await assert.rejects(github.updateBody(7, "x"), /gh failed with exit code 1: not logged in/);
});
