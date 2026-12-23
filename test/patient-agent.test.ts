import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Agent, AgentRequest, AgentResult } from "../src/tools/agent.ts";
import { createPatientAgent, withProgress } from "../src/tools/patient-agent.ts";

const request: AgentRequest = {
  cwd: ".",
  promptFile: "p",
  mode: "build",
  timeoutSec: 1,
  maxRequests: 1,
  runDir: "run",
};
const result = { exitCode: 1, quotaExceeded: true } as AgentResult;

/** Out of quota for the first `times` runs. */
function limited(times: number) {
  const dirs: string[] = [];
  const agent: Agent = {
    async run({ runDir }) {
      dirs.push(runDir);
      return { ...result, quotaExceeded: dirs.length <= times };
    },
  };
  return { agent, dirs };
}

function patient(agent: Agent, deadline: number) {
  let time = 0;
  const waits: unknown[] = [];
  const made = createPatientAgent(agent, {
    sleep: async (ms) => {
      time += ms;
    },
    now: () => time,
    deadline,
    onWait: (data) => waits.push(data),
  });
  return { made, waits };
}

test("waits ten minutes and asks again in a new run folder", async () => {
  const { agent, dirs } = limited(2);
  const { made, waits } = patient(agent, 3_600_000);
  assert.equal((await made.run(request)).quotaExceeded, false);
  assert.deepEqual(dirs, ["run", "run-retry1", "run-retry2"]);
  assert.deepEqual(waits[0], { reason: "the agent is out of quota", minutes: 10 });
});

test("gives the result back when the deadline is near", async () => {
  const { agent, dirs } = limited(99);
  const { made } = patient(agent, 15 * 60_000);
  assert.equal((await made.run(request)).quotaExceeded, true);
  assert.equal(dirs.length, 2);
});

test("reports progress only while a run lasts", async () => {
  const seconds: number[] = [];
  const slow: Agent = {
    async run() {
      await sleep(60);
      return result;
    },
  };
  await withProgress(slow, (value) => seconds.push(value), 10).run(request);
  const count = seconds.length;
  assert.ok(count > 0);
  await sleep(30);
  assert.equal(seconds.length, count);
});
