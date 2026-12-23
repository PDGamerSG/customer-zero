import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { WorkItem } from "../target.ts";
import { CONTROL_ID, readBefore, renderControl, renderItem, type Renders } from "./before.ts";
import { COVER_SUBJECT, PROOF_MARK, repairFix, testCommandOf } from "./builder.ts";
import { growthProblem } from "./grow-only.ts";
import { addSpend, checkoutItem, leadCustomer, logHandoff, slotDir } from "./item.ts";
import {
  differingLines,
  evidenceText,
  hasVisibleText,
  quoteChange,
  viewsOf,
  withoutPadding,
} from "./quotes.ts";
import type {
  CaseRender,
  CheckLine,
  CrewDeps,
  JudgeResult,
  ProveResult,
  Spend,
  Verification,
  VerifyResult,
} from "./types.ts";

const MAX_CHANGED_FILES = 25;
const OUTPUT_TAIL_CHARS = 3000;
const HANDOFF_REASON_CHARS = 200;
const NOT_RECORDED = "not recorded";

type Outcome = { result: string } | { problem: string };
type Context = {
  deps: CrewDeps;
  item: WorkItem;
  prove: ProveResult;
  dir: string;
  before: Renders;
  /** Filled by the check of the item's customers, for the quotes. */
  after: CaseRender[];
};

/** Runs the grown test on the sources as they were before the fix, where it must still fail. */
async function failsWithoutFix({ deps, item, prove, dir }: Context, grown: string): Promise<string | null> {
  const headSha = await deps.git.headSha(dir);
  try {
    await checkoutItem(deps, item, prove.testSha);
    const path = join(dir, prove.testFile);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, grown);
    const { code, output } = await deps.runTargetCommand(dir, testCommandOf(deps, item));
    if (code !== null && code !== 0 && output.includes(PROOF_MARK)) return null;
    return "the grown proving test no longer fails without the fix; the first assertions must still run";
  } finally {
    await checkoutItem(deps, item, headSha);
  }
}

/** The proving test stays as it was; after a coverage round it may have grown. */
async function testProblem(context: Context): Promise<string | null> {
  const { deps, prove, dir } = context;
  const subjects = await deps.git.commitSubjects(dir, prove.testSha, "HEAD");
  if (!subjects.some((subject) => subject.startsWith(COVER_SUBJECT))) {
    return `the proving test ${prove.testFile} was changed; put it back as it was`;
  }
  const first = await deps.git.fileAt(dir, prove.testSha, prove.testFile);
  if (first === null) return "the first version of the proving test could not be read";
  const grown = await deps.git.fileAt(dir, "HEAD", prove.testFile);
  if (grown === null) return "the grown proving test could not be read";
  return growthProblem(first, grown) ?? failsWithoutFix(context, grown);
}

async function checkFiles(context: Context): Promise<Outcome> {
  const { deps, prove, dir } = context;
  const changed = await deps.git.changedFiles(dir, prove.testSha);
  if (changed.includes(prove.testFile)) {
    const problem = await testProblem(context);
    if (problem) return { problem };
  }
  if (changed.length === 0) return { problem: "no file was changed, so nothing is fixed" };
  if (changed.length > MAX_CHANGED_FILES) {
    return { problem: `${changed.length} files changed, at most ${MAX_CHANGED_FILES} may` };
  }
  const prefixes = [...deps.target.protectedPaths, `${deps.target.testDir}/`];
  const refused = changed.filter(
    (file) => file !== prove.testFile && prefixes.some((prefix) => file.startsWith(prefix)),
  );
  if (refused.length > 0) return { problem: `these files may not change: ${refused.join(", ")}` };
  return { result: `${changed.length} changed, none protected` };
}

async function runCheck(context: Context, command: string, what: string): Promise<Outcome> {
  const { code, output } = await context.deps.runTargetCommand(context.dir, command);
  if (code === 0) return { result: "passed" };
  return { problem: `${what} fails (\`${command}\`):\n${output.slice(-OUTPUT_TAIL_CHARS)}` };
}

function findingKeys({ customerId, lang, findings }: CaseRender): string[] {
  return findings.map(({ rule, field }) => JSON.stringify([rule, field, customerId, lang]));
}

function isItemFinding(item: WorkItem, found: CaseRender["findings"][number]): boolean {
  return found.rule === item.rule && found.field === item.field;
}

function where({ caseId, customerId, lang }: CaseRender): string {
  return `${caseId} for ${customerId} in ${lang}`;
}

/** A finding of this render that is not among the ones known from before the fix. */
function newFinding(known: Set<string>, render: CaseRender): { problem: string } | null {
  const fresh = findingKeys(render).findIndex((key) => !known.has(key));
  const found = render.findings[fresh];
  return found ? { problem: `new finding ${found.rule} in ${where(render)}: ${found.evidence}` } : null;
}

async function checkCustomers(context: Context): Promise<Outcome> {
  const { deps, item, dir, before } = context;
  context.after = await renderItem(deps, item, dir);
  const rendered = new Set(context.after.map(where));
  const missing = before.item.find((render) => !rendered.has(where(render)));
  if (missing) return { problem: `${where(missing)} no longer renders` };
  const known = new Set(before.item.flatMap(findingKeys));
  for (const render of context.after) {
    const left = render.findings.find((found) => isItemFinding(item, found));
    if (left) return { problem: `${item.rule} is still there in ${where(render)}: ${left.evidence}` };
    const fresh = newFinding(known, render);
    if (fresh) return fresh;
  }
  return { result: `no ${item.rule} left and no new finding in ${context.after.length} renders` };
}

function shown(line: string | undefined): string {
  if (line === undefined) return "(no line)";
  return hasVisibleText(withoutPadding(line)) ? line : "(only invisible preview padding)";
}

function difference(render: CaseRender, was: string | undefined, is: string | undefined): Outcome {
  return {
    problem: `the output for ${where(render)} changed.\nbefore: ${shown(was)}\nafter: ${shown(is)}`,
  };
}

/** Names the first line that differs, or says that only the markup does. */
function sameBytes(before: CaseRender, after: CaseRender): Outcome | null {
  if (before.html === after.html && before.text === after.text) return null;
  const change = quoteChange(before, after);
  if (change) return difference(after, change.before ?? undefined, change.after ?? undefined);
  return { problem: `the markup or spacing of ${where(after)} changed; it must stay byte for byte` };
}

/** For output that showed the defect itself: only the lines that held it may differ. */
function onlyDefectLines(before: CaseRender, after: CaseRender, evidence: string[]): Outcome | null {
  const afterViews = viewsOf(after);
  for (const [view, lines] of viewsOf(before).entries()) {
    const changed = afterViews[view] ?? [];
    const differing = differingLines(lines, changed);
    const stray = differing.find((index) => !evidence.some((part) => lines[index]?.includes(part)));
    const bad = lines.length === changed.length ? stray : differing[0];
    if (bad !== undefined) return difference(after, lines[bad], changed[bad]);
  }
  return null;
}

/** A finding still open on another case has its own work item; that output must then not change. */
function compareControl(item: WorkItem, before: CaseRender, after: CaseRender): Outcome | null {
  const fresh = newFinding(new Set(findingKeys(before)), after);
  if (fresh) return fresh;
  const own = before.findings.filter((found) => isItemFinding(item, found));
  if (own.length === 0) return sameBytes(before, after);
  if (after.findings.some((found) => isItemFinding(item, found))) {
    if (before.caseId !== item.caseId) return sameBytes(before, after);
    return { problem: `${item.rule} is still there in ${where(after)}` };
  }
  const evidence = own.map((found) => evidenceText(found.evidence)).filter((part) => part !== "");
  return onlyDefectLines(before, after, evidence);
}

async function checkControl({ deps, item, dir, before }: Context): Promise<Outcome> {
  const after = new Map((await renderControl(deps, dir)).map((render) => [where(render), render]));
  for (const render of before.control) {
    const now = after.get(where(render));
    if (!now) return { problem: `${where(render)} no longer renders` };
    const outcome = compareControl(item, render, now);
    if (outcome) return outcome;
  }
  return { result: `${before.control.length} renders as before` };
}

const CHECKS: [string, (context: Context) => Promise<Outcome>][] = [
  ["Changed files", checkFiles],
  ["Proving test", (context) => runCheck(context, testCommandOf(context.deps, context.item), "the proving test")],
  ["Awkward customers", checkCustomers],
  [`Customer "${CONTROL_ID}"`, checkControl],
  ["Target tests", (context) => runCheck(context, context.deps.target.testCommand, "the target's test command")],
];

/** The lines shown to a reader, from the lead customer's render in English when there is one. */
function quotes({ item, before, after }: Context): { before: string; after: string } {
  const customerId = leadCustomer(item);
  const langs = item.occurrences.filter((one) => one.customerId === customerId).map(({ lang }) => lang);
  const lang = langs.includes("en") ? "en" : langs[0];
  const isLead = (render: CaseRender) => render.customerId === customerId && render.lang === lang;
  const was = before.item.find(isLead);
  const is = after.find(isLead);
  const change = was && is ? quoteChange(was, is) : null;
  return { before: change?.before ?? item.before, after: change?.after ?? NOT_RECORDED };
}

async function runChecks(context: Context): Promise<Verification> {
  const checks: CheckLine[] = [];
  for (const [name, check] of CHECKS) {
    const outcome = await check(context);
    if ("problem" in outcome) return { ok: false, problem: outcome.problem };
    checks.push({ name, result: outcome.result });
  }
  return { ok: true, ...quotes(context), checks };
}

/** Checks the committed head of the item's slot; what the commands leave behind is removed. */
export async function verifyHead(
  deps: CrewDeps,
  item: WorkItem,
  prove: ProveResult,
): Promise<Verification> {
  const dir = slotDir(deps.target, item.id);
  const before = readBefore(deps, item);
  try {
    return await runChecks({ deps, item, prove, dir, before, after: [] });
  } finally {
    await deps.git.discard(dir);
  }
}

export type RepairPlan = {
  startSha: string;
  maxRepairs: number;
  /** A problem known already: repair first, then verify. */
  firstProblem?: string;
  /** The number of the first repair, for the names of its files. */
  firstAttempt?: number;
  /** SonarQube refuses only what no test runs: the repairs add to the proving test. */
  coverage?: boolean;
};

/** The log of the Gatekeeper's verification sending the work back to the Builder. */
function logSentBack(deps: CrewDeps, item: WorkItem, problem: string): void {
  const [firstLine = ""] = problem.split("\n", 1);
  const reason = firstLine.slice(0, HANDOFF_REASON_CHARS);
  logHandoff(deps, item, { from: "gatekeeper", to: "builder", reason });
}

export async function verifyWithRepairs(
  deps: CrewDeps,
  item: WorkItem,
  judge: JudgeResult,
  prove: ProveResult,
  startSha: string,
  maxRepairs: number,
  { firstProblem, firstAttempt = 1, coverage = false }: Omit<RepairPlan, "startSha" | "maxRepairs"> = {},
): Promise<VerifyResult> {
  await checkoutItem(deps, item, startSha);
  const spent: Spend[] = [];
  let headSha = startSha;
  let problem = firstProblem ?? null;
  let checked: Verification | null = problem === null ? await verifyHead(deps, item, prove) : null;
  for (let repair = 0; repair < maxRepairs && !checked?.ok; repair += 1) {
    problem = checked?.ok === false ? checked.problem : (problem ?? "");
    // Without a check of its own, the problem came from the gate, which has logged it.
    if (checked) logSentBack(deps, item, problem);
    // A refused try must not make the Builder forget which lines no test runs.
    const told = coverage && checked && firstProblem ? `${firstProblem}\nYour last try was refused: ${problem}` : problem;
    const step = { problem: told, attempt: firstAttempt + repair, coverage };
    const fixed = await repairFix(deps, item, judge, prove, step);
    spent.push(fixed);
    headSha = fixed.headSha;
    checked = await verifyHead(deps, item, prove);
  }
  const rest = { headSha, repairs: spent.length, ...addSpend(...spent), stop: null };
  if (checked?.ok) return { ...checked, ...rest, problem: null };
  const last = checked?.problem ?? problem;
  return { ok: false, before: item.before, after: NOT_RECORDED, checks: [], problem: last, ...rest };
}
