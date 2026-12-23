import { join, resolve } from "node:path";
import type { AgentMode } from "../tools/agent.ts";
import type { WorkItem } from "../target.ts";
import { slotDir } from "./item.ts";
import type { NextAgent, RoleTurn } from "./omega-agents.ts";
import { writePrompt } from "./prompts.ts";
import type { CrewDeps, Spend } from "./types.ts";
import type { AgentResult } from "../tools/agent.ts";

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
  next?: NextAgent,
): Promise<RoleTurn> {
  const name = `${stepName}-${attempt}`;
  const promptFile = writePrompt(deps.stateDir, item.id, name, promptText);
  const stamp = deps.now().toISOString().replaceAll(":", "-");
  const { judgeTimeoutSec, buildTimeoutSec, maxRequests } = deps.limits;
  const request = {
    cwd: slotDir(deps.target, item.id),
    promptFile,
    mode,
    timeoutSec: mode === "read-only" ? judgeTimeoutSec : buildTimeoutSec,
    maxRequests,
    runDir: resolve(join(deps.stateDir, "agent-runs", item.id, `${name}-${stamp}`)),
  };
  const turn = await deps.runAs(stepName === "judge" ? "judge" : "builder", request, next);
  if (turn.result.quotaExceeded) throw new AgentQuotaError(`The agent is out of quota (${name})`);
  return turn;
}

export function spendOf({ costUsd, sessionId }: AgentResult): Spend {
  return { costUsd, sessions: sessionId === null ? [] : [sessionId] };
}
