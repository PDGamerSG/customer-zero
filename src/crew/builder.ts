import type { WorkItem } from "../target.ts";
import { runBuilderOrJudge, spendOf } from "./agent-step.ts";
import { CONTROL_ID, saveBefore } from "./before.ts";
import { addSpend, checkoutItem, logHandoff, pairOf, slotDir } from "./item.ts";
import { asData, commonSlots, fillPrompt, findingSlots } from "./prompts.ts";
import type { CrewDeps, FixResult, JudgeResult, ProveResult, RepairResult, Spend } from "./types.ts";

const PROOF_TRIES = 2;
export const PROOF_MARK = "customer-zero:";
const OUTPUT_TAIL_CHARS = 2000;
/** Starts the subject of a coverage round's commit: the branch remembers that there was one. */
export const COVER_SUBJECT = "test: cover ";

function testName({ caseId, id }: WorkItem): string {
  return `customer-zero-${caseId.replace(/[^a-z0-9]/g, "-")}-${id.slice(0, 8)}.test.ts`;
}

export function testFileOf(deps: CrewDeps, item: WorkItem): string {
  return `${deps.target.testDir}/${testName(item)}`;
}

export function testCommandOf(deps: CrewDeps, item: WorkItem): string {
  return deps.target.testFileCommand.replaceAll("{file}", testName(item));
}

function commitMessage(subject: string, sessions: string[]): string {
  const trailers = sessions.map((session) => `Tirion-Session: ${session}`);
  return trailers.length === 0 ? subject : `${subject}\n\n${trailers.join("\n")}`;
}

/** The slots of the three Builder prompts. */
function builderSlots(deps: CrewDeps, item: WorkItem, judge: JudgeResult): Record<string, string> {
  return {
    ...commonSlots(deps),
    ...findingSlots(deps, item),
    file: judge.file,
    line: String(judge.line),
    reason: asData(judge.reason),
    testFile: testFileOf(deps, item),
    command: testCommandOf(deps, item),
  };
}

/** The control customer's name, which the proving test must also show. */
function ordinaryName({ customers }: CrewDeps): string {
  const ordinary = customers.find(({ id }) => id === CONTROL_ID);
  return asData(JSON.stringify(ordinary?.name ?? null));
}

async function onlyTheTest(deps: CrewDeps, item: WorkItem, baseSha: string): Promise<string | null> {
  const testFile = testFileOf(deps, item);
  const changed = await deps.git.changedFiles(slotDir(deps.target, item.id), baseSha);
  if (changed.length === 1 && changed[0] === testFile) return null;
  const found = changed.join(", ") || "none";
  return `exactly one file, ${testFile}, must be new; changed files: ${found}`;
}

/** What keeps the checkout from being a proof, or null when it is one. */
async function proofProblem(deps: CrewDeps, item: WorkItem, baseSha: string): Promise<string | null> {
  const before = await onlyTheTest(deps, item, baseSha);
  if (before) return before;
  const dir = slotDir(deps.target, item.id);
  const { code, output } = await deps.runTargetCommand(dir, testCommandOf(deps, item));
  if (code === 0) return "the test passes, but it must fail now";
  const tail = output.slice(-OUTPUT_TAIL_CHARS);
  if (code === null) return `the test did not finish:\n${tail}`;
  if (!output.includes(PROOF_MARK)) {
    return `the test failed without a "${PROOF_MARK}" assertion message:\n${tail}`;
  }
  // The run itself must not leave files that would be committed.
  return onlyTheTest(deps, item, baseSha);
}

export async function proveDefect(
  deps: CrewDeps,
  item: WorkItem,
  judge: JudgeResult,
): Promise<ProveResult> {
  const testFile = testFileOf(deps, item);
  const { baseSha } = judge;
  const dir = await checkoutItem(deps, item, baseSha);
  await saveBefore(deps, item, dir);
  const spent: Spend[] = [];
  let problem: string | null = null;
  for (let attempt = 1; attempt <= PROOF_TRIES; attempt += 1) {
    await checkoutItem(deps, item, baseSha);
    const slots = {
      ...builderSlots(deps, item, judge),
      ordinaryName: ordinaryName(deps),
      problem: asData(problem ?? "none"),
    };
    const prompt = fillPrompt("prove", slots);
    const { result } = await runBuilderOrJudge(deps, item, "prove", attempt, "build", prompt);
    spent.push(spendOf(result));
    problem = await proofProblem(deps, item, baseSha);
    if (problem === null) {
      const spend = addSpend(...spent);
      const subject = `test: show ${item.rule} in ${item.caseId}`;
      const testSha = await deps.git.commitAll(dir, commitMessage(subject, spend.sessions));
      return { testFile, testSha, ...spend, stop: null };
    }
  }
  await deps.git.discard(dir);
  const stop = { status: "parked", reason: `no failing test: ${problem}` } as const;
  return { testFile, testSha: baseSha, ...addSpend(...spent), stop };
}

/** Runs the Builder on the checkout as it is and commits what it left. */
async function buildAndCommit(
  deps: CrewDeps,
  item: WorkItem,
  step: { name: string; attempt: number; prompt: string; subject?: string },
): Promise<RepairResult> {
  const { name, attempt, prompt, subject = "fix: " } = step;
  const { result, traceId } = await runBuilderOrJudge(deps, item, name, attempt, "build", prompt);
  const spend = spendOf(result);
  const message = commitMessage(`${subject}${item.rule} in ${item.caseId}`, spend.sessions);
  const headSha = await deps.git.commitAll(slotDir(deps.target, item.id), message);
  logHandoff(deps, item, { from: "builder", to: "gatekeeper", reason: `${name} committed`, traceId });
  return { headSha, ...spend, stop: null };
}

export async function fixDefect(
  deps: CrewDeps,
  item: WorkItem,
  judge: JudgeResult,
  prove: ProveResult,
): Promise<FixResult> {
  await checkoutItem(deps, item, prove.testSha);
  deps.log.event("fix-start", pairOf(item));
  const prompt = fillPrompt("fix", builderSlots(deps, item, judge));
  const { headSha, ...rest } = await buildAndCommit(deps, item, { name: "fix", attempt: 1, prompt });
  return { fixSha: headSha, ...rest };
}

export function repairFix(
  deps: CrewDeps,
  item: WorkItem,
  judge: JudgeResult,
  prove: ProveResult,
  { problem, attempt, coverage }: { problem: string; attempt: number; coverage: boolean },
): Promise<RepairResult> {
  const slots = { ...builderSlots(deps, item, judge), testFile: prove.testFile, problem: asData(problem) };
  const prompt = fillPrompt(coverage ? "cover" : "repair", slots);
  const subject = coverage ? COVER_SUBJECT : undefined;
  return buildAndCommit(deps, item, { name: "repair", attempt, prompt, ...(subject && { subject }) });
}
