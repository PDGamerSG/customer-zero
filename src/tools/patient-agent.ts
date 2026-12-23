import type { Agent } from "./agent.ts";

const DEFAULT_WAIT_MS = 10 * 60 * 1000;
const PROGRESS_EVERY_MS = 2 * 60 * 1000;

export type Patience = {
  /** Must keep the process alive, or a wait would end it. */
  sleep: (ms: number) => Promise<void>;
  waitMs?: number;
  /** Milliseconds since the epoch. No retry starts after it. */
  deadline: number;
  now?: () => number;
  onWait: (data: { reason: string; minutes: number }) => void;
};

/** Waits out a used-up quota and asks again. */
export function createPatientAgent(agent: Agent, patience: Patience): Agent {
  const { sleep, waitMs = DEFAULT_WAIT_MS, deadline, now = Date.now, onWait } = patience;
  return {
    async run(request) {
      let result = await agent.run(request);
      for (let retry = 1; result.quotaExceeded && now() + waitMs < deadline; retry += 1) {
        onWait({ reason: "the agent is out of quota", minutes: waitMs / 60_000 });
        await sleep(waitMs);
        result = await agent.run({ ...request, runDir: `${request.runDir}-retry${retry}` });
      }
      return result;
    },
  };
}

/** Reports how long a run has lasted, again and again while it lasts. */
export function withProgress(
  agent: Agent,
  onProgress: (seconds: number) => void,
  everyMs = PROGRESS_EVERY_MS,
): Agent {
  return {
    async run(request) {
      const began = Date.now();
      const timer = setInterval(() => onProgress(Math.round((Date.now() - began) / 1000)), everyMs);
      timer.unref();
      try {
        return await agent.run(request);
      } finally {
        clearInterval(timer);
      }
    },
  };
}
