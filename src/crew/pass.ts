import { join } from "node:path";
import type { OmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import type { RunLog } from "../runlog.ts";
import {
  groupFindings,
  inspect,
  inspectHostile,
  writePrivateFindings,
  type TargetConfig,
  type TargetLine,
  type WorkItem,
} from "../target.ts";
import { finishStopped } from "./gatekeeper.ts";
import { checkCatalogue, inspectPass } from "./inspector.ts";
import { isSettledItem, leadCustomer, ledgerKeys, pairOf } from "./item.ts";
import { judgeItem } from "./judge.ts";
import type { PairCounts, PassRecord } from "./pass-record.ts";
import { listTonight, pairKeyOf, type OpenPairs } from "./postmaster.ts";
import type { Queue } from "./queue.ts";
import { renderLines, sendPass, type RenderPass } from "./sender.ts";
import type { CrewDeps } from "./types.ts";
import { runWorkItem, type ItemOutcome } from "./work-item-task.ts";

const AT_INPUT = "rejected-at-input";

export type Night = {
  deps: CrewDeps;
  journal: OmegaDurableTaskJournalStore;
  queue: Queue;
  config: TargetConfig;
  catalogue: string | null;
  renderPass: RenderPass;
  maxItems: number;
  cases?: string[];
  dryRun: boolean;
  /** Milliseconds since the epoch. */
  deadline: number;
  stopped: () => boolean;
  /** Only with `--once`: the one pass, kept across restarts. */
  record?: PassRecord;
};

export type DryRow = {
  item: WorkItem;
  verdict: string;
  at: string;
  seconds: number;
  costUsd: number | null;
};

export type PassResult = { decided: number; rows: DryRow[] };

type Merge = { prUrl: string; mergeSha: string };

export function logError(log: RunLog, where: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  log.event("crew-error", { where, message });
}

function isOver({ deps, deadline, stopped }: Night): boolean {
  return stopped() || deps.now().getTime() >= deadline;
}

function isWanted({ cases }: Night, { caseId }: WorkItem): boolean {
  return !cases || cases.includes(caseId);
}

/** True while the queue holds work this night may do. */
export function hasWaiting(night: Night): boolean {
  return night.queue.all().some((item) => isWanted(night, item));
}

/** No agent can help: the app's own rule is what refuses the name. */
function logRejected({ log }: CrewDeps, item: WorkItem) {
  const reason = "the app's own input rule refuses this customer's real name";
  const [file = item.caller, line] = item.caller.split(":");
  const ruling = { verdict: "needs-person", file, line: Number(line ?? 0), reason, sessionId: null };
  log.event("verdict", { ...pairOf(item), ...ruling });
  return ruling;
}

async function parkRejected(deps: CrewDeps, item: WorkItem): Promise<ItemOutcome> {
  const { reason } = logRejected(deps, item);
  await finishStopped(deps, item, { status: "parked", reason }, null);
  return { status: "parked", reason };
}

/** The cases of which every customer rendered in every language without an error. */
function completeCases(lines: TargetLine[], cases: string[], customers: string[], langs: string[]): Set<string> {
  const rendered = new Set(
    lines.filter((line) => !("error" in line)).map((line) => JSON.stringify([pairKeyOf(line), line.lang])),
  );
  const has = (caseId: string, customerId: string) =>
    langs.every((lang) => rendered.has(JSON.stringify([pairKeyOf({ caseId, customerId }), lang])));
  return new Set(cases.filter((caseId) => customers.every((customerId) => has(caseId, customerId))));
}

/** The item is gone from the render: the pull request that was just merged fixed it too. */
function settleFixed({ deps, queue }: Night, item: WorkItem, lines: TargetLine[], merge: Merge): void {
  const decidedAt = deps.now().toISOString();
  const hashes = new Map(lines.map((line) => [pairKeyOf(line), line.templateHash]));
  for (const { customerId, templateHash } of ledgerKeys(item)) {
    const key = pairKeyOf({ caseId: item.caseId, customerId });
    deps.ledger.settle({
      templateId: item.caseId,
      customerId,
      templateHash: hashes.get(key) ?? templateHash,
      status: "fixed",
      findingRule: item.rule,
      prUrl: merge.prUrl,
      commitSha: merge.mergeSha,
      decidedAt,
      reason: null,
    });
  }
  queue.done(item.id);
  deps.log.event("step-skipped-already-done", {
    itemId: item.id,
    templateId: item.caseId,
    customerId: leadCustomer(item),
    stepId: "all",
    fixedBy: merge.prUrl,
  });
}

/** One cause is often behind several items, so the queue is looked at again after a merge. */
async function refreshQueue(night: Night, merge: Merge): Promise<void> {
  const { deps, queue, renderPass, config } = night;
  const waiting = queue.all();
  if (waiting.length === 0) return;
  await deps.git.updateMain();
  const cases = [...new Set(waiting.map(({ caseId }) => caseId))];
  const customers = deps.customers.filter(({ kind }) => kind !== "hostile").map(({ id }) => id);
  const sender = { stateDir: deps.stateDir, render: renderPass };
  const lines = await renderLines(sender, "items.jsonl", { cases, customers });
  const complete = completeCases(lines, cases, customers, config.langs);
  const fresh = new Map(groupFindings(inspect(lines)).map((item) => [item.id, item]));
  for (const item of waiting.filter(({ caseId }) => complete.has(caseId))) {
    const found = fresh.get(item.id);
    if (found) queue.add([found]);
    else settleFixed(night, item, lines, merge);
  }
}

async function refreshSafely(night: Night, merge: Merge): Promise<void> {
  try {
    await refreshQueue(night, merge);
  } catch (error) {
    logError(night.deps.log, "refresh after a merge", error);
  }
}

/** Runs one queued item. True when it is decided. */
export async function workOn(night: Night, item: WorkItem): Promise<boolean> {
  const { deps, journal, queue } = night;
  const where = `item ${item.id}`;
  try {
    queue.markStarted(item.id);
    // After the mark: a kill in between leaves the item in progress, and it is written down on resume.
    night.record?.tried(item.id, item.rule !== AT_INPUT);
    const outcome =
      item.rule === AT_INPUT ? await parkRejected(deps, item) : await runWorkItem(deps, journal, item);
    if (outcome.status === "failed") {
      logError(deps.log, where, outcome.error);
      queue.release(item.id);
      return false;
    }
    queue.done(item.id);
    if (outcome.status === "fixed") await refreshSafely(night, outcome);
    return true;
  } catch (error) {
    logError(deps.log, where, error);
    queue.release(item.id);
    return false;
  }
}

/** Each item at most once in a pass; parking at input is free, so it has no limit. */
async function workQueue(night: Night): Promise<number> {
  const before = night.record?.read();
  const tried = new Set(before?.tried);
  let started = before?.counted ?? 0;
  let decided = 0;
  const canStart = (item: WorkItem) =>
    !tried.has(item.id) && isWanted(night, item) && (item.rule === AT_INPUT || started < night.maxItems);
  const next = () => (isOver(night) ? undefined : night.queue.all().find((item) => canStart(item)));
  for (let item = next(); item; item = next()) {
    tried.add(item.id);
    if (item.rule !== AT_INPUT) started += 1;
    if (await workOn(night, item)) decided += 1;
  }
  return decided;
}

async function judgeOnly({ deps }: Night, item: WorkItem): Promise<DryRow> {
  const began = deps.now().getTime();
  const seconds = () => Math.round((deps.now().getTime() - began) / 1000);
  if (item.rule === AT_INPUT) {
    const { verdict } = logRejected(deps, item);
    return { item, verdict, at: item.caller, seconds: seconds(), costUsd: null };
  }
  try {
    const { verdict, file, line, costUsd } = await judgeItem(deps, item);
    return { item, verdict, at: `${file}:${line}`, seconds: seconds(), costUsd };
  } catch (error) {
    logError(deps.log, `item ${item.id}`, error);
    return { item, verdict: "error", at: "-", seconds: seconds(), costUsd: null };
  }
}

async function judgeAll(night: Night, items: WorkItem[]): Promise<DryRow[]> {
  const rows: DryRow[] = [];
  let asked = 0;
  for (const item of items) {
    const free = item.rule === AT_INPUT;
    if (isOver(night) || (!free && asked >= night.maxItems)) continue;
    if (!free) asked += 1;
    rows.push(await judgeOnly(night, item));
  }
  return rows;
}

function scanSafely({ deps, catalogue }: Night): void {
  if (catalogue === null) return;
  try {
    checkCatalogue(deps, catalogue);
  } catch (error) {
    logError(deps.log, "catalogue scan", error);
  }
}

/** The hostile findings stay in the private folder; the log gets the counts. */
async function checkHostile({ deps }: Night, lines: TargetLine[]): Promise<void> {
  const hostile = inspectHostile(lines);
  await writePrivateFindings(deps.stateDir, hostile.findings);
  const { passed, blockedAtInput, findings } = hostile;
  const heldCauses = new Set(findings.map(({ rule, field }) => JSON.stringify([rule, field]))).size;
  deps.log.event("hostile-checked", { passed, blockedAtInput, heldCauses });
}

/** An item without customers has no pairs to filter, so its own row takes it off the queue. */
function dropSettled({ deps, queue }: Night): void {
  for (const item of queue.all().filter((one) => isSettledItem(deps.ledger, one))) queue.done(item.id);
}

function countPairs({ open, settled }: OpenPairs): PairCounts {
  const count = (lines: TargetLine[]) => new Set(lines.map((line) => pairKeyOf(line))).size;
  return { open: count(open), settled: count(settled) };
}

function logIfEmpty({ deps, queue }: Night, pairs: PairCounts): void {
  if (queue.all().length > 0) return;
  deps.log.event("queue-empty", { rendered: pairs.open + pairs.settled, ...pairs });
}

async function workThrough(night: Night, pairs: PairCounts): Promise<PassResult> {
  const decided = await workQueue(night);
  logIfEmpty(night, pairs);
  return { decided, rows: [] };
}

/**
 * Renders, inspects and works through the queue; a dry run only judges. A pass that was cut after
 * it had filled the queue goes on from there.
 */
export async function runPass(night: Night): Promise<PassResult> {
  const { deps, config, renderPass, cases, dryRun } = night;
  const { stateDir, ledger, log } = deps;
  await deps.git.updateMain();
  const cut = night.record?.read().pairs;
  if (cut) return workThrough(night, cut);
  const tonight = listTonight(deps.customers, config, cases);
  const sent = await sendPass({ stateDir, ledger, log, render: renderPass }, tonight);
  await checkHostile(night, sent.lines);
  const items = inspectPass(deps, sent, config.langs);
  scanSafely(night);
  if (dryRun) {
    const fresh = items.filter((item) => !isSettledItem(ledger, item));
    return { decided: 0, rows: await judgeAll(night, fresh) };
  }
  night.queue.add(items);
  dropSettled(night);
  const pairs = countPairs(sent);
  night.record?.queued(pairs);
  return workThrough(night, pairs);
}

/** Where a dry run keeps its own files. */
export function dryDir(stateDir: string): string {
  return join(stateDir, "dry-run");
}
