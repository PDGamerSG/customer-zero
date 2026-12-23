import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { STEP_IDS } from "../src/crew/work-item-task.ts";
import { createRunLog, readRunLog, type RunLog } from "../src/runlog.ts";
import type { KillFacts } from "./fixtures/kill-scenario.ts";
import { tellStory } from "./fixtures/kill-story.ts";

const root = mkdtempSync(join(tmpdir(), "kill-story-"));
after(() => rmSync(root, { recursive: true, force: true }));

function finish(log: RunLog, stepId: string, resumed = false): void {
  log.event("step-start", { stepId, resumed });
  log.event("step-done", { stepId });
}

/** The log of a night killed during `fix`. `rerun` names finished steps that the second crew runs again. */
function night(name: string, rerun: string[] = []): KillFacts {
  const log = createRunLog(join(root, name), "run");
  log.event("run-start", {});
  finish(log, "judge");
  finish(log, "prove");
  log.event("step-start", { stepId: "fix", resumed: false });
  log.event("run-resume", {});
  for (const stepId of ["judge", "prove"]) {
    if (rerun.includes(stepId)) finish(log, stepId);
    else log.event("step-skipped-already-done", { stepId });
  }
  finish(log, "fix", true);
  for (const stepId of STEP_IDS.slice(3)) finish(log, stepId);
  log.event("pr-merged", { templateId: "welcome", customerId: "no-name", prUrl: "url" });
  return {
    firstPid: 4711,
    secondPid: 4722,
    agentPid: 4712,
    textAtKill: "half edit\n",
    events: readRunLog(log.path).events,
    pullRequests: 1,
    finalFile: "finished edit\n",
  };
}

test("a good night is told step by step and passes", () => {
  const story = tellStory(night("good"), 6);
  assert.deepEqual([story.ranTwice, story.pullRequests, story.passed], [0, 1, true]);
  assert.equal(
    story.lines.join("\n"),
    `Pull-the-plug test, with stand-ins for Tirion, GitHub and SonarQube. No keys and no network.

1. The crew starts (process 4711).
     judge    done
     prove    done
     fix      started
2. kill -9 while the fix is half written. The file says "half edit".
3. The crew starts again (process 4722).
     judge    already done, skipped
     prove    already done, skipped
     fix      was cut, runs again from a clean copy
     verify   done
     publish  done
     gate     done
     merge    done

Finished steps that ran twice: 0
Pull requests opened: 1
The file now says "finished edit".
PASSED in 6 seconds`,
  );
});

test("a night where prove ran twice says so and fails", () => {
  const story = tellStory(night("twice", ["prove"]), 6);
  assert.deepEqual([story.ranTwice, story.passed], [1, false]);
  assert.ok(story.lines.includes("Finished steps that ran twice: 1"));
  assert.equal(story.lines.at(-1), "FAILED in 6 seconds");
});

test("a second pull request, an unfinished file or no merge fails", () => {
  const good = night("other");
  const wrong: Partial<KillFacts>[] = [
    { pullRequests: 2 },
    { finalFile: "half edit\n" },
    { events: good.events.filter(({ kind }) => kind !== "pr-merged") },
  ];
  for (const change of wrong) {
    assert.equal(tellStory({ ...good, ...change }, 6).passed, false, Object.keys(change).join());
  }
});
