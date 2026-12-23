import { createHash } from "node:crypto";
import {
  omegaDurableTaskStepIdempotencyKey,
  planOmegaDurableTaskRecovery,
  runOmegaDurableTaskEpoch,
  type JsonValue,
  type OmegaDurableTaskEpochReceipt,
  type OmegaDurableTaskJournalStore,
  type OmegaDurableTaskRecoveryPlan,
  type OmegaDurableTaskStepHandlerContext,
} from "@future-agi/omega-core";
import type { WorkItem } from "../target.ts";
import { fixDefect, proveDefect } from "./builder.ts";
import { finishStopped, gateItem, mergeItem, publishItem, verifyItem } from "./gatekeeper.ts";
import { addSpend, contentHash, logHandoff } from "./item.ts";
import { judgeItem } from "./judge.ts";
import type { CrewDeps, GatedItem, MergeResult, Spend, StepResult, Stop } from "./types.ts";

export const STEP_IDS = ["judge", "prove", "fix", "verify", "publish", "gate", "merge"] as const;
type StepId = (typeof STEP_IDS)[number];

export type ItemOutcome =
  | { status: "fixed"; prUrl: string; mergeSha: string }
  | { status: "clean" | "parked"; reason: string }
  | { status: "failed"; error: string; attempt: number };

const MAX_ATTEMPTS = 2;
/** A step may wait for a quota. */
const CLAIM_LEASE_MS = 12 * 60 * 60 * 1000;
/** The record that says an item was given up after its attempts failed. */
const GIVE_UP_STEP = "give-up";
const CAPPED_STEPS: readonly StepId[] = ["prove", "fix"];

/** What each step does with the results before it, which are keyed by step id. */
const STEPS: Record<StepId, (deps: CrewDeps, item: WorkItem, prior: GatedItem) => Promise<StepResult>> = {
  judge: (deps, item) => judgeItem(deps, item),
  prove: (deps, item, { judge }) => proveDefect(deps, item, judge),
  fix: (deps, item, { judge, prove }) => fixDefect(deps, item, judge, prove),
  verify: (deps, item, { judge, prove, fix }) => verifyItem(deps, item, judge, prove, fix),
  publish: publishItem,
  gate: gateItem,
  merge: mergeItem,
};

type Task = { deps: CrewDeps; journal: OmegaDurableTaskJournalStore; item: WorkItem };
type Epoch = Task & { epochId: string; interrupted: readonly string[] };

/** When the template changes, the same item is new work. */
function contentOf(item: WorkItem): string {
  const { customers, templateHashes } = item;
  if (customers.length === 0) return contentHash(item).slice(0, 8);
  const hashes = JSON.stringify(Object.values(templateHashes).sort((a, b) => a.localeCompare(b)));
  return createHash("sha256").update(hashes).digest("hex").slice(0, 8);
}

function stopOf(results: Readonly<Record<string, unknown>>): Stop | null {
  const stops = Object.values(results).map((result) => (result as { stop?: Stop | null }).stop);
  return stops.find((stop) => stop) ?? null;
}

/** The stop that takes the step's place when the item has cost too much already. */
function overCap(deps: CrewDeps, stepId: StepId, prior: GatedItem): StepResult | null {
  if (!CAPPED_STEPS.includes(stepId)) return null;
  const { costUsd } = addSpend(...(Object.values(prior) as Spend[]));
  if (costUsd === null || costUsd < deps.limits.itemCostCapUsd) return null;
  return { costUsd: null, sessions: [], stop: { status: "parked", reason: "cost cap reached" } };
}

/** The Inspector's item reaches the Judge once: a later attempt is not a new handoff. */
function logArrival({ deps, item, epochId }: Epoch, stepId: StepId): void {
  if (stepId !== "judge" || !epochId.endsWith("-attempt-1")) return;
  logHandoff(deps, item, { from: "inspector", to: "judge", reason: `finding: ${item.rule}` });
}

async function runStep(epoch: Epoch, context: OmegaDurableTaskStepHandlerContext): Promise<JsonValue> {
  const { deps, item, epochId, interrupted } = epoch;
  if (stopOf(context.priorResults)) return { skipped: true };
  const stepId = context.stepId as StepId;
  const about = { itemId: item.id, stepId, epochId };
  deps.log.event("step-start", { ...about, resumed: interrupted.includes(stepId) });
  logArrival(epoch, stepId);
  const began = deps.now().getTime();
  const prior = context.priorResults as unknown as GatedItem;
  const result = overCap(deps, stepId, prior) ?? (await STEPS[stepId](deps, item, prior));
  if (result.stop) {
    const { publish } = prior as Partial<GatedItem>;
    await finishStopped(deps, item, result.stop, publish?.prUrl ?? null);
  }
  deps.log.event("step-done", { ...about, ms: deps.now().getTime() - began });
  return result as unknown as JsonValue;
}

function outcomeOf(receipt: OmegaDurableTaskEpochReceipt): ItemOutcome {
  const results = Object.fromEntries(receipt.steps.map(({ stepId, result }) => [stepId, result ?? {}]));
  const stop = stopOf(results);
  if (stop) return { status: stop.status, reason: stop.reason };
  const { prUrl, mergeSha } = results["merge"] as unknown as MergeResult;
  return { status: "fixed", prUrl, mergeSha };
}

/** A resumed epoch says what it does not do again; a finished one says nothing. */
function logReplays({ deps, item, epochId }: Epoch, { completedStepIds }: OmegaDurableTaskRecoveryPlan): void {
  if (completedStepIds.length === STEP_IDS.length) return;
  for (const stepId of completedStepIds) {
    deps.log.event("step-skipped-already-done", { itemId: item.id, stepId, epochId });
  }
}

/** Runs or resumes one attempt. */
async function runAttempt(
  task: Task,
  plan: OmegaDurableTaskRecoveryPlan,
): Promise<OmegaDurableTaskEpochReceipt> {
  const { item, journal } = task;
  const { epochId, startedStepIds } = plan;
  // The caller holds the lock, so every started step is dead. `unsafeStartedStepIds` would miss one
  // started in this very millisecond, or before the clock was set back.
  const epoch: Epoch = { ...task, epochId, interrupted: startedStepIds };
  logReplays(epoch, plan);
  return runOmegaDurableTaskEpoch({
    taskId: item.id,
    epochId,
    journal,
    claimLeaseMs: CLAIM_LEASE_MS,
    takeOverStepIds: startedStepIds,
    steps: STEP_IDS.map((stepId) => ({
      stepId,
      stepKind: "activity",
      handler: async (context) => ({ result: await runStep(epoch, context) }),
    })),
  });
}

function giveUpRecord(item: WorkItem) {
  const ids = { taskId: item.id, epochId: `${contentOf(item)}-gave-up`, stepId: GIVE_UP_STEP };
  return { ...ids, idempotencyKey: omegaDurableTaskStepIdempotencyKey(ids) };
}

/**
 * Parks an item whose attempts have all failed. The pull request gets no comment: the error is
 * internal text, and the pull request is public.
 */
async function giveUp({ deps, journal, item }: Task, error: string): Promise<ItemOutcome> {
  const reason = `failed twice: ${error}`;
  await finishStopped(deps, item, { status: "parked", reason }, null);
  await journal.save({ ...giveUpRecord(item), stepKind: "activity", status: "succeeded", result: { reason } });
  return { status: "parked", reason };
}

async function failureOf({ journal, item }: Task, epochId: string): Promise<string | undefined> {
  const [failed] = await journal.list({ taskId: item.id, epochId, status: "failed" });
  return failed?.error;
}

/** The caller holds the single-instance lock. One call runs at most one attempt. */
export async function runWorkItem(
  deps: CrewDeps,
  journal: OmegaDurableTaskJournalStore,
  item: WorkItem,
  { maxAttempts = MAX_ATTEMPTS }: { maxAttempts?: number } = {},
): Promise<ItemOutcome> {
  const task: Task = { deps, journal, item };
  const given = await journal.get(giveUpRecord(item).idempotencyKey);
  if (given) return { status: "parked", reason: (given.result as { reason: string }).reason };
  let lastError = "unknown error";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const epochId = `${contentOf(item)}-attempt-${attempt}`;
    const plan = await planOmegaDurableTaskRecovery({
      taskId: item.id,
      epochId,
      journal,
      expectedStepIds: STEP_IDS,
      staleAfterMs: 0,
    });
    if (plan.failedStepIds.length > 0) {
      lastError = (await failureOf(task, epochId)) ?? lastError;
      continue;
    }
    const receipt = await runAttempt(task, plan);
    if (receipt.status === "succeeded") return outcomeOf(receipt);
    const error = receipt.steps.at(-1)?.error ?? lastError;
    if (attempt >= maxAttempts) return giveUp(task, error);
    return { status: "failed", error, attempt };
  }
  return giveUp(task, lastError);
}

/** True when nothing is left to run for this content: an attempt is complete, or it was given up. */
export async function isDecided(journal: OmegaDurableTaskJournalStore, item: WorkItem): Promise<boolean> {
  if (await journal.get(giveUpRecord(item).idempotencyKey)) return true;
  const prefix = `${contentOf(item)}-attempt-`;
  const succeeded = await journal.list({ taskId: item.id, status: "succeeded" });
  const last = STEP_IDS.at(-1);
  // Steps run in order, so the last one succeeds only in a complete attempt.
  return succeeded.some(({ epochId, stepId }) => stepId === last && epochId.startsWith(prefix));
}
