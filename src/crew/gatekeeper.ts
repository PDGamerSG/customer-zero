import { existsSync } from "node:fs";
import type { PairStatus } from "../ledger.ts";
import { readRunLog } from "../runlog.ts";
import type { WorkItem } from "../target.ts";
import type { PullRequest } from "../tools/github.ts";
import { cardOf, titleOf } from "./card.ts";
import { addSpend, branchOf, checkoutItem, costField, ledgerKeys, logHandoff, pairOf } from "./item.ts";
import type {
  BuiltItem,
  CrewDeps,
  FixResult,
  GatedItem,
  JudgeResult,
  MergeResult,
  ProveResult,
  PublishResult,
  Stop,
  VerifyResult,
} from "./types.ts";
import { verifyWithRepairs } from "./verify.ts";

export { gateItem } from "./gate.ts";

const VERIFY_REPAIRS = 2;

export async function verifyItem(
  deps: CrewDeps,
  item: WorkItem,
  judge: JudgeResult,
  prove: ProveResult,
  fix: FixResult,
): Promise<VerifyResult> {
  const verified = await verifyWithRepairs(deps, item, judge, prove, fix.fixSha, VERIFY_REPAIRS);
  const { ok, before, after, problem } = verified;
  const outcome = ok ? { ok, before, after } : { ok, error: problem ?? "" };
  const { costUsd } = addSpend(prove, fix, verified);
  deps.log.event("fix-result", { ...pairOf(item), ...outcome, ...costField(costUsd) });
  if (ok) return verified;
  return { ...verified, stop: { status: "parked", reason: `fix did not pass: ${problem}` } };
}

export async function publishItem(
  deps: CrewDeps,
  item: WorkItem,
  results: BuiltItem,
): Promise<PublishResult> {
  const { headSha } = results.verify;
  const branch = branchOf(deps.target, item);
  const dir = await checkoutItem(deps, item, headSha);
  await deps.git.push(dir, branch);
  const body = cardOf(item, results, { gate: "waiting", commitSha: headSha, extra: [] });
  const input = { branch, title: titleOf(item), body, headSha };
  const { number, url } = await deps.github.ensurePullRequest(input);
  deps.log.event("pr-opened", { ...pairOf(item), prUrl: url });
  return { prNumber: number, prUrl: url, headSha, costUsd: null, sessions: [], stop: null };
}

type Settlement = { status: PairStatus; prUrl: string | null; commitSha: string | null; reason: string | null };

/** One ledger row for every customer of the item, or one for an item without any. */
function settleAll(deps: CrewDeps, item: WorkItem, settlement: Settlement): void {
  const decidedAt = deps.now().toISOString();
  for (const key of ledgerKeys(item)) {
    deps.ledger.settle({
      templateId: item.caseId,
      ...key,
      findingRule: item.rule,
      decidedAt,
      ...settlement,
    });
  }
}

function mergeLogged(deps: CrewDeps, item: WorkItem, prUrl: string): boolean {
  if (!existsSync(deps.log.path)) return false;
  return readRunLog(deps.log.path).events.some(
    (event) => event.kind === "pr-merged" && event.data.itemId === item.id && event.data.prUrl === prUrl,
  );
}

/** Merges unless an earlier try of this step did. */
async function mergeOnce(
  deps: CrewDeps,
  item: WorkItem,
  prNumber: number,
  headSha: string,
): Promise<PullRequest> {
  const found = await deps.github.findPullRequest(branchOf(deps.target, item));
  if (found?.state === "MERGED" && found.number === prNumber && found.headSha === headSha) return found;
  return deps.github.merge(prNumber, headSha);
}

export async function mergeItem(
  deps: CrewDeps,
  item: WorkItem,
  results: GatedItem,
): Promise<MergeResult> {
  const { prNumber, prUrl } = results.publish;
  const { mergeSha } = await mergeOnce(deps, item, prNumber, results.gate.headSha);
  if (mergeSha === null) throw new Error(`Pull request ${prNumber} has no merge commit`);
  settleAll(deps, item, { status: "fixed", prUrl, commitSha: mergeSha, reason: null });
  if (!mergeLogged(deps, item, prUrl)) {
    deps.log.event("pr-merged", { ...pairOf(item), prUrl });
    logHandoff(deps, item, { from: "gatekeeper", to: "reporter", reason: "merged" });
  }
  return { prUrl, mergeSha, costUsd: null, sessions: [], stop: null };
}

export async function finishStopped(
  deps: CrewDeps,
  item: WorkItem,
  stop: Stop,
  prUrl: string | null,
): Promise<void> {
  const { status, reason } = stop;
  settleAll(deps, item, { status, prUrl, commitSha: null, reason });
  if (status !== "parked") return;
  deps.log.event("parked", { ...pairOf(item), reason });
  logHandoff(deps, item, { from: "gatekeeper", to: "reporter", reason });
  if (prUrl === null) return;
  const pullRequest = await deps.github.findPullRequest(branchOf(deps.target, item));
  if (pullRequest?.url === prUrl) await deps.github.comment(pullRequest.number, reason);
}
