import assert from "node:assert/strict";
import { test } from "node:test";
import { alive, runKillScenario } from "./fixtures/kill-scenario.ts";
import { tellStory } from "./fixtures/kill-story.ts";

test("the scenario returns the facts of a night that was cut and went on", { timeout: 240_000 }, async () => {
  const told: string[] = [];
  const facts = await runKillScenario({ onStep: (text) => told.push(text) });

  assert.notEqual(facts.firstPid, facts.secondPid);
  assert.deepEqual(
    [facts.textAtKill, facts.pullRequests, facts.finalFile],
    ["half edit\n", 1, "finished edit\n"],
  );
  assert.ok(!alive(facts.agentPid), "the orphaned agent is gone");
  const story = tellStory(facts, 0);
  assert.equal(story.passed, true, story.lines.join("\n"));
  // What was told while it ran is what the log says afterwards, without the intro and the summary.
  assert.deepEqual(told, story.lines.slice(2, -5));
});
