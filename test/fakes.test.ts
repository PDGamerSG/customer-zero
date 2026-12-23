import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeGit } from "./fakes/fake-git.ts";
import { createFakeGitHub } from "./fakes/fake-github.ts";
import { createFakeSonar } from "./fakes/fake-sonar.ts";

test("the fakes carry one work item from checkout to merge", async () => {
  const git = createFakeGit();
  const github = createFakeGitHub((branch) => git.remote.get(branch) ?? null);
  const sonar = createFakeSonar();
  const input = { branch: "fix/a", title: "t", body: "b", headSha: "h" };

  await git.checkoutAt("slot", "fix/a", await git.baseSha());
  git.edit("slot", "b.ts", "a.ts");
  const head = await git.commitAll("slot", "fix");
  assert.equal(await git.commitAll("slot", "again"), head);
  assert.deepEqual(await git.changedFiles("slot", git.base), ["a.ts", "b.ts"]);
  await git.push("slot", "fix/a");
  await assert.rejects(git.push("slot", "main"), /base branch/);

  const { number } = await github.ensurePullRequest(input);
  await github.ensurePullRequest(input);
  assert.equal(github.created, 1);
  github.checkStates = ["pending", "passed"];
  const states = [await github.checks(number), await github.checks(number), await github.checks(number)];
  assert.deepEqual(states, ["pending", "passed", "passed"]);

  sonar.gates = [{ status: "NONE" }, { status: "OK", analysedSha: () => head }];
  assert.equal((await sonar.prGateStatus(number)).analysedSha, null);
  assert.equal((await sonar.prGateStatus(number)).analysedSha, head);

  await assert.rejects(github.merge(number, "stale"), /cannot be merged/);
  assert.equal((await github.merge(number, head)).state, "MERGED");
  await github.comment(number, "done");
  await github.comment(number, "done");
  assert.deepEqual(github.pullRequests[0]?.comments, ["done"]);
  assert.equal((await github.findPullRequest("fix/a"))?.mergeSha, "merge-1");
  assert.equal(git.calls.push, 2);
});
