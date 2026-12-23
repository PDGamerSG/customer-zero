import type { WorkItem } from "../target.ts";
import type { GateStatus } from "../tools/sonar.ts";
import { addSpend, branchOf, checkoutItem, costField, logHandoff, pairOf, slotDir } from "./item.ts";
import { refreshCard } from "./card.ts";
import { hasCoverageFailure, onlyCoverageFails, uncoveredText } from "./coverage.ts";
import type { GateState } from "./proof-card.ts";
import type { CrewDeps, GateResult, PublishedItem, Spend, Stop, VerifyResult } from "./types.ts";
import { verifyWithRepairs } from "./verify.ts";

const MAX_GATE_REPAIRS = 2;
const CI_PROBLEM = "the pull request's own tests failed in CI";

/** Asks until there is an answer; null when the time is up. */
async function poll<T>(
  deps: CrewDeps,
  { pollMs, timeoutMs }: { pollMs: number; timeoutMs: number },
  ask: () => Promise<T | null>,
): Promise<T | null> {
  const deadline = deps.now().getTime() + timeoutMs;
  let answer = await ask();
  while (answer === null && deps.now().getTime() < deadline) {
    await deps.sleep(pollMs);
    answer = await ask();
  }
  return answer;
}

type Watch = { deps: CrewDeps; item: WorkItem; prNumber: number; headSha: string };

function awaitChecks({ deps, item, prNumber, headSha }: Watch): Promise<"passed" | "failed" | null> {
  return poll(deps, deps.target.checks, async () => {
    // Right after a push GitHub can still answer for the old head.
    const pullRequest = await deps.github.findPullRequest(branchOf(deps.target, item));
    if (pullRequest?.headSha !== headSha) return null;
    const state = await deps.github.checks(prNumber);
    return state === "pending" ? null : state;
  });
}

function awaitGate({ deps, prNumber, headSha }: Watch): Promise<GateStatus | null> {
  return poll(deps, deps.target.gate, async () => {
    const gate = await deps.sonar.prGateStatus(prNumber);
    return gate.status !== "NONE" && gate.analysedSha === headSha ? gate : null;
  });
}

function failedConditions({ conditions }: GateStatus): string {
  const failed = conditions
    .filter(({ status }) => status === "ERROR")
    .map(({ metric, actual, threshold }) => `${metric} is ${actual} (limit ${threshold})`);
  return failed.join("; ") || "no condition named";
}

/** Only helps the Builder, so a failed call must not fail the gate step. */
async function uncoveredLines(deps: CrewDeps, prNumber: number): Promise<string[]> {
  try {
    return uncoveredText(await deps.sonar.prUncovered(prNumber));
  } catch {
    return uncoveredText([]);
  }
}

/** What the Builder is told, and whether coverage is all that is wrong. */
async function issueText(deps: CrewDeps, prNumber: number, gate: GateStatus) {
  const issues = await deps.sonar.prIssues(prNumber);
  const lines = issues.map(
    ({ file, line, rule, message }) => `- ${file}:${line ?? "?"} ${rule}: ${message}`,
  );
  if (hasCoverageFailure(gate.conditions)) lines.push(...(await uncoveredLines(deps, prNumber)));
  return {
    problem: [`SonarQube rejected the change: ${failedConditions(gate)}`, ...lines].join("\n"),
    coverage: issues.length === 0 && onlyCoverageFails(gate.conditions),
  };
}

type Look =
  | { kind: "accepted" }
  | { kind: "stuck"; reason: string }
  | { kind: "rejected"; detail: string; problem: string; coverage: boolean };

function logGate(watch: Watch, data: { passed: boolean; detail?: string; skipped?: boolean }): void {
  const { deps, item, headSha } = watch;
  deps.log.event("gate-result", { ...pairOf(item), commitSha: headSha, ...data });
}

/** One wait for the check and then the gate, on one head commit. */
async function lookAt(watch: Watch): Promise<Look> {
  const checks = await awaitChecks(watch);
  if (checks === null) return { kind: "stuck", reason: "checks-not-finished" };
  if (checks === "failed") {
    logGate(watch, { passed: false, detail: CI_PROBLEM });
    return { kind: "rejected", detail: CI_PROBLEM, problem: CI_PROBLEM, coverage: false };
  }
  if (!watch.deps.target.gate.required) {
    logGate(watch, { passed: false, skipped: true, detail: "skipped (not required)" });
    return { kind: "stuck", reason: "gate-not-asked" };
  }
  const gate = await awaitGate(watch);
  if (gate === null) return { kind: "stuck", reason: "gate-not-computed" };
  if (gate.status === "OK") {
    logGate(watch, { passed: true });
    return { kind: "accepted" };
  }
  const detail = failedConditions(gate);
  logGate(watch, { passed: false, detail });
  return { kind: "rejected", detail, ...(await issueText(watch.deps, watch.prNumber, gate)) };
}

function logRepair(deps: CrewDeps, item: WorkItem, repaired: VerifyResult): void {
  const { ok, before, after, problem, costUsd } = repaired;
  const outcome = ok ? { ok, before, after } : { ok, error: problem ?? "" };
  deps.log.event("fix-result", { ...pairOf(item), ...outcome, ...costField(costUsd) });
}

type Progress = {
  headSha: string;
  /** Repair rounds used, which the commits on the pull request keep across a restart. */
  rounds: number;
  spent: Spend[];
};

/** Repairs, verifies and pushes. False when the repair did not pass verification. */
async function repairRound(
  deps: CrewDeps,
  item: WorkItem,
  results: PublishedItem,
  progress: Progress,
  { problem, coverage }: { problem: string; coverage: boolean },
): Promise<boolean> {
  const { judge, prove } = results;
  const repaired = await verifyWithRepairs(
    deps,
    item,
    judge,
    prove,
    progress.headSha,
    MAX_GATE_REPAIRS - progress.rounds,
    { firstProblem: problem, firstAttempt: progress.rounds + 1, coverage },
  );
  progress.spent.push(repaired);
  logRepair(deps, item, repaired);
  if (!repaired.ok) return false;
  const dir = slotDir(deps.target, item.id);
  const commits = await deps.git.commitCount(dir, progress.headSha, repaired.headSha);
  // A repair that changed nothing has used its round too.
  progress.rounds += Math.max(repaired.repairs, commits);
  await deps.git.push(dir, branchOf(deps.target, item));
  progress.headSha = repaired.headSha;
  return true;
}

function ended(progress: Progress, gate: string, stop: Stop | null): GateResult {
  return { headSha: progress.headSha, gate, ...addSpend(...progress.spent), stop };
}

function parked(progress: Progress, gate: string, reason: string): GateResult {
  return ended(progress, gate, { status: "parked", reason });
}

async function watchPullRequest(
  deps: CrewDeps,
  item: WorkItem,
  results: PublishedItem,
  progress: Progress,
): Promise<GateResult> {
  const { prNumber } = results.publish;
  const card = (state: GateState) =>
    refreshCard(deps, item, results, { gate: state, commitSha: progress.headSha, extra: progress.spent });
  for (;;) {
    const look = await lookAt({ deps, item, prNumber, headSha: progress.headSha });
    if (look.kind === "stuck") return parked(progress, "waiting", look.reason);
    if (look.kind === "accepted") {
      await card("passed");
      return ended(progress, "passed", null);
    }
    await card("failed");
    const reason = `gate rejected: ${look.detail}`;
    if (progress.rounds >= MAX_GATE_REPAIRS) return parked(progress, "failed", reason);
    logHandoff(deps, item, { from: "gatekeeper", to: "builder", reason: look.detail });
    if (!(await repairRound(deps, item, results, progress, look))) {
      return parked(progress, "failed", reason);
    }
    await card("waiting");
  }
}

export async function gateItem(
  deps: CrewDeps,
  item: WorkItem,
  results: PublishedItem,
): Promise<GateResult> {
  const { publish } = results;
  // A restart can follow a pushed repair, so the pull request says where the head is.
  const pullRequest = await deps.github.findPullRequest(branchOf(deps.target, item));
  if (pullRequest?.number !== publish.prNumber) {
    const progress = { headSha: publish.headSha, rounds: 0, spent: [] };
    return parked(progress, "waiting", "pull-request-closed");
  }
  const { headSha } = pullRequest;
  const dir = await checkoutItem(deps, item, headSha);
  const rounds = await deps.git.commitCount(dir, publish.headSha, headSha);
  return watchPullRequest(deps, item, results, { headSha, rounds, spent: [] });
}
