import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import type { Ledger } from "../ledger.ts";
import type { HandoffData, PairData } from "../runlog.ts";
import type { WorkItem } from "../target.ts";
import type { CrewDeps, CrewTarget, Spend } from "./types.ts";

const MAX_SLOTS = 4;

/** The same item always gets the same worktree folder. */
export function slotDir(target: CrewTarget, itemId: string): string {
  const slots = Math.min(Math.max(target.slots, 1), MAX_SLOTS);
  const number = Number.parseInt(createHash("sha256").update(itemId).digest("hex").slice(0, 8), 16);
  return resolve(join(target.slotsDir, `wt${(number % slots) + 1}`));
}

export function branchOf({ branchPrefix }: Pick<CrewTarget, "branchPrefix">, item: WorkItem): string {
  return `${branchPrefix}${item.id}`;
}

/** Puts the item's branch at `sha` in its slot and returns the slot's folder. */
export async function checkoutItem(deps: CrewDeps, item: WorkItem, sha: string): Promise<string> {
  const dir = slotDir(deps.target, item.id);
  await deps.git.checkoutAt(dir, branchOf(deps.target, item), sha);
  return dir;
}

export function leadCustomer(item: WorkItem): string {
  return item.customers[0] ?? "";
}

export function contentHash(item: WorkItem): string {
  return createHash("sha256").update(JSON.stringify(item)).digest("hex");
}

export type LedgerKey = { customerId: string; templateHash: string };

/** An item without customers still needs a row, or it would come back every pass. */
function ownKey(item: WorkItem): LedgerKey {
  return { customerId: `item:${item.id}`, templateHash: contentHash(item) };
}

/** The ledger rows that stand for an item: one per customer, else one for the item itself. */
export function ledgerKeys(item: WorkItem): LedgerKey[] {
  if (item.customers.length === 0) return [ownKey(item)];
  return item.customers.map((customerId) => ({ customerId, templateHash: item.templateHashes[customerId] ?? "" }));
}

/**
 * True for an item without customers that was decided before. Items with customers are left to
 * the pairs, which the Postmaster filters.
 */
export function isSettledItem(ledger: Ledger, item: WorkItem): boolean {
  if (item.customers.length > 0) return false;
  const { customerId, templateHash } = ownKey(item);
  return ledger.isSettled(item.caseId, customerId, templateHash);
}

/** What every event about an item says. */
export function pairOf(item: WorkItem): PairData {
  return { templateId: item.caseId, customerId: leadCustomer(item), itemId: item.id };
}

export function logHandoff(deps: CrewDeps, item: WorkItem, handoff: Omit<HandoffData, keyof PairData>): void {
  deps.log.event("handoff", { ...pairOf(item), ...handoff });
}

/** `cost_usd` is left out when unknown, which is not the same as zero. */
export function costField(costUsd: number | null): { cost_usd?: number } {
  return costUsd === null ? {} : { cost_usd: costUsd };
}

export function addSpend(...parts: Spend[]): Spend {
  const known = parts.flatMap(({ costUsd }) => (costUsd === null ? [] : [costUsd]));
  return {
    costUsd: known.length === 0 ? null : known.reduce((total, cost) => total + cost, 0),
    sessions: [...new Set(parts.flatMap(({ sessions }) => sessions))],
  };
}

export function itemDir(deps: CrewDeps, item: WorkItem): string {
  return join(deps.stateDir, "items", item.id);
}
