import { join, resolve } from "node:path";
import type { AgentMode, AgentResult } from "../tools/agent.ts";
import type { WorkItem } from "../target.ts";
import { slotDir } from "./item.ts";
import { writePrompt } from "./prompts.ts";
import type { CrewDeps, Spend } from "./types.ts";

export class AgentQuotaError extends Error {
  override name = "AgentQuotaError";
}

/**
 * Runs the agent in the item's slot. An exit code other than 0 does not mean nothing was
 * done, so callers judge by the files in the worktree.
 */
export async function runBuilderOrJudge(
  deps: CrewDeps,
  item: WorkItem,
  stepName: string,
  attempt: number,
  mode: AgentMode,
  promptText: string,
): Promise<AgentResult> {
  const name = `${stepName}-${attempt}`;
  const promptFile = writePrompt(deps.stateDir, item.id, name, promptText);
  const stamp = deps.now().toISOString().replaceAll(":", "-");
  const { judgeTimeoutSec, buildTimeoutSec, maxRequests } = deps.limits;
  const result = await deps.agent.run({
    cwd: slotDir(deps.target, item.id),
    promptFile,
    mode,
    timeoutSec: mode === "read-only" ? judgeTimeoutSec : buildTimeoutSec,
    maxRequests,
    runDir: resolve(join(deps.stateDir, "agent-runs", item.id, `${name}-${stamp}`)),
  });
  if (result.quotaExceeded) throw new AgentQuotaError(`The agent is out of quota (${name})`);
  return result;
}

export function spendOf({ costUsd, sessionId }: AgentResult): Spend {
  return { costUsd, sessions: sessionId === null ? [] : [sessionId] };
}
