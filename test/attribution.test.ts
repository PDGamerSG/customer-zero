import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryOmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import { runWorkItem } from "../src/crew/work-item-task.ts";
import { createFakeCrew, FIXED_FILE, item } from "./fakes/fake-crew.ts";

const ATTRIBUTION = /co-authored-by|generated with/i;

test("the crew's commits, pull request title and proof card carry no attribution line", async () => {
  const crew = createFakeCrew();
  // The first fix changes a file but not the output, so there is a repair commit too.
  crew.scripts.fix = ({ cwd }) => crew.git.edit(cwd, FIXED_FILE);
  const messages: string[] = [];
  const { commitAll } = crew.git;
  crew.git.commitAll = (dir, message) => {
    messages.push(message);
    return commitAll(dir, message);
  };
  const outcome = await runWorkItem(crew.deps, new InMemoryOmegaDurableTaskJournalStore(), item);
  assert.equal(outcome.status, "fixed");
  // The proving test, the fix and the repair.
  assert.equal(messages.length, 3);
  const [pullRequest] = crew.github.pullRequests;
  assert.ok(pullRequest);
  for (const text of [...messages, pullRequest.title, pullRequest.body]) {
    assert.doesNotMatch(text, ATTRIBUTION);
  }
});
