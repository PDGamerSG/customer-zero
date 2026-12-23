import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { HandoffRequest } from "@future-agi/omega-core";
import type { WorkItem } from "../target.ts";
import { runBuilderOrJudge, spendOf } from "./agent-step.ts";
import { addSpend, checkoutItem, costField, logHandoff, pairOf } from "./item.ts";
import type { RoleTurn } from "./omega-agents.ts";
import { commonSlots, fillPrompt, findingSlots } from "./prompts.ts";
import { publicReason } from "./public-reason.ts";
import { VERDICTS } from "./types.ts";
import type { CrewDeps, JudgeResult, Ruling, Spend, Stop, Verdict } from "./types.ts";

const VERDICT_FILE = "customer-zero-verdict.json";
const TRIES = 2;

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function toRuling(value: unknown): Ruling | null {
  if (typeof value !== "object" || value === null) return null;
  const { verdict, file, line, reason } = value as Record<string, unknown>;
  const known = VERDICTS.find((name) => name === verdict);
  if (!known || !isText(file) || !isText(reason)) return null;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) return null;
  // The only way a reason gets in, so nothing unfiltered is logged, handed off or published.
  return { verdict: known, file, line, reason: publicReason(reason) };
}

/** Null when the file is missing or does not hold a valid verdict. */
function readRuling(path: string): Ruling | null {
  try {
    return toRuling(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

function stopFor(verdict: Verdict, reason: string): Stop | null {
  if (verdict === "real-defect") return null;
  const status = verdict === "needs-person" ? "parked" : "clean";
  return { status, reason: `${verdict}: ${reason}` };
}

/** Whom the verdict hands the item to: nobody, unless there is work left for someone. */
function handoffFor(ruling: Ruling | null): HandoffRequest | undefined {
  if (ruling?.verdict !== "real-defect" && ruling?.verdict !== "needs-person") return undefined;
  const { verdict, file, line, reason } = ruling;
  const toAgentId = verdict === "real-defect" ? "builder" : "reporter";
  return { toAgentId, reason, payload: { file, line } };
}

type Answer = Pick<RoleTurn, "result" | "handoff" | "traceId"> & { ruling: Ruling; spend: Spend };

/** The Judge changes no files, and any stray change is discarded. */
async function askJudge(deps: CrewDeps, item: WorkItem, dir: string): Promise<Answer> {
  const prompt = fillPrompt("judge", { ...commonSlots(deps), ...findingSlots(deps, item) });
  const path = join(dir, VERDICT_FILE);
  const spent: Spend[] = [];
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    rmSync(path, { force: true });
    try {
      const next = () => handoffFor(readRuling(path));
      const turn = await runBuilderOrJudge(deps, item, "judge", attempt, "read-only", prompt, next);
      spent.push(spendOf(turn.result));
      const ruling = readRuling(path);
      if (ruling) return { ...turn, ruling, spend: addSpend(...spent) };
    } finally {
      await deps.git.discard(dir);
    }
  }
  throw new Error(`The Judge left no valid ${VERDICT_FILE} for item ${item.id}`);
}

export async function judgeItem(deps: CrewDeps, item: WorkItem): Promise<JudgeResult> {
  await deps.git.fetch();
  const baseSha = await deps.git.baseSha();
  const dir = await checkoutItem(deps, item, baseSha);
  const { ruling, result, handoff, traceId, spend } = await askJudge(deps, item, dir);
  deps.log.event("verdict", {
    ...pairOf(item),
    ...ruling,
    ...costField(spend.costUsd),
    sessionId: result.sessionId,
  });
  if (handoff) {
    const { toAgentId, reason } = handoff;
    logHandoff(deps, item, { from: "judge", to: toAgentId, reason, traceId });
  }
  return { ...ruling, baseSha, handoff, ...spend, stop: stopFor(ruling.verdict, ruling.reason) };
}
