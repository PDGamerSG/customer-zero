import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { scanCatalogue, type CatalogueHit } from "../catalogue-scan.ts";
import type { Ledger, PairStatus } from "../ledger.ts";
import type { RunLog } from "../runlog.ts";
import { groupFindings, inspect, type TargetFinding, type TargetLine, type WorkItem } from "../target.ts";
import { pairKeyOf, type OpenPairs } from "./postmaster.ts";

const EMAIL_PACKAGE = "packages/email/";
const CATALOGUE_ID = "catalogue";
const EVERY_CUSTOMER = "every customer";

export type InspectorDeps = { ledger: Ledger; log: RunLog; now: () => Date };

function uniqueBy<T>(values: T[], key: (value: T) => string): T[] {
  const found = new Map<string, T>();
  for (const value of values) {
    if (!found.has(key(value))) found.set(key(value), value);
  }
  return [...found.values()];
}

function findingKey({ caseId, customerId, rule, field }: TargetFinding): string {
  return JSON.stringify([caseId, customerId, rule, field]);
}

function settle(
  { ledger, now }: InspectorDeps,
  row: { templateId: string; customerId: string; templateHash: string },
  status: PairStatus,
  reason: string | null,
): void {
  const decidedAt = now().toISOString();
  ledger.settle({ ...row, status, reason, decidedAt, findingRule: null, prUrl: null, commitSha: null });
}

function logFindings({ log }: InspectorDeps, findings: TargetFinding[]): void {
  for (const { caseId, customerId, rule, field, where } of findings) {
    log.event("finding", { templateId: caseId, customerId, rule, field, ...(where && { where }) });
  }
}

/** A pair is clean when every language rendered and none of them shows a finding. */
function settleClean(deps: InspectorDeps, open: TargetLine[], findings: TargetFinding[], langs: string[]): void {
  const found = new Set(findings.map((one) => pairKeyOf(one)));
  for (const [key, lines] of Map.groupBy(open, (line) => pairKeyOf(line))) {
    const rendered = new Set(lines.map(({ lang }) => lang));
    const [first] = lines;
    if (!first || found.has(key) || !langs.every((lang) => rendered.has(lang))) continue;
    const { caseId, customerId, templateHash } = first;
    settle(deps, { templateId: caseId, customerId, templateHash }, "clean", null);
    deps.log.event("pair-clean", { templateId: caseId, customerId });
  }
}

function logCases({ log }: InspectorDeps, { open, settled }: OpenPairs, findings: TargetFinding[]): void {
  const done = new Set(settled.map((line) => pairKeyOf(line)));
  const pairs = uniqueBy([...settled, ...open], (line) => pairKeyOf(line));
  for (const [caseId, ofCase] of Map.groupBy(pairs, (line) => line.caseId)) {
    log.event("case-checked", {
      caseId,
      pairs: ofCase.length,
      settled: ofCase.filter((line) => done.has(pairKeyOf(line))).length,
      findings: findings.filter((found) => found.caseId === caseId).length,
    });
  }
}

/** Looks at the open pairs, records what it saw and returns the work to do. */
export function inspectPass(deps: InspectorDeps, pairs: OpenPairs, langs: string[]): WorkItem[] {
  const all = inspect(pairs.open);
  const unique = uniqueBy(all, findingKey);
  logFindings(deps, unique);
  settleClean(deps, pairs.open, all, langs);
  logCases(deps, pairs, unique);
  return groupFindings(all);
}

/** A message used in an email is proved by rendering it, so only the others are reported here. */
function isOutsideEmails({ references }: CatalogueHit): boolean {
  return references.flatMap((line) => line.split(/\s+/)).every((one) => !one.startsWith(EMAIL_PACKAGE));
}

/** Parks each such message for a person, once. */
export function checkCatalogue(deps: InspectorDeps, path: string): void {
  for (const hit of scanCatalogue(readFileSync(path, "utf8")).filter((one) => isOutsideEmails(one))) {
    const templateHash = createHash("sha256").update(hit.msgid).digest("hex");
    if (deps.ledger.isSettled(CATALOGUE_ID, EVERY_CUSTOMER, templateHash)) continue;
    const where = hit.references.join(", ") || "no reference";
    const reason = `Quotes make a placeholder print literally in "${hit.msgid}" (${where}); an email render cannot prove it`;
    const pair = { templateId: CATALOGUE_ID, customerId: EVERY_CUSTOMER };
    settle(deps, { ...pair, templateHash }, "parked", reason);
    deps.log.event("parked", { ...pair, itemId: templateHash.slice(0, 16), reason });
  }
}
