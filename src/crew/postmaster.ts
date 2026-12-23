import type { Customer } from "../customers.ts";
import type { Ledger } from "../ledger.ts";
import type { TargetConfig, TargetLine } from "../target.ts";

export type Tonight = { customers: string[]; langs: string[]; cases?: string[] };

export type OpenPairs = { settled: TargetLine[]; open: TargetLine[] };

/** What to render: hostile customers too, for their own check. */
export function listTonight(customers: Customer[], config: TargetConfig, cases?: string[]): Tonight {
  return { customers: customers.map(({ id }) => id), langs: config.langs, ...(cases && { cases }) };
}

export function pairKeyOf({ caseId, customerId }: { caseId: string; customerId: string }): string {
  return JSON.stringify([caseId, customerId]);
}

/**
 * The hash of a pair comes from its render, so this filters after rendering. Hostile lines are
 * in neither list: they never count and never reach the ledger.
 */
export function openPairs(lines: TargetLine[], ledger: Ledger): OpenPairs {
  const pairs: OpenPairs = { settled: [], open: [] };
  for (const line of lines.filter(({ customerKind }) => customerKind !== "hostile")) {
    const { caseId, customerId, templateHash } = line;
    const settled = ledger.isSettled(caseId, customerId, templateHash);
    (settled ? pairs.settled : pairs.open).push(line);
  }
  return pairs;
}
