import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import type { PairData } from "../runlog.ts";
import type { WorkItem } from "../target.ts";
import type { CrewDeps, CrewTarget, Spend } from "./types.ts";

const MAX_SLOTS = 4;

/** The same item always gets the same worktree folder. */
export function slotDir(target: CrewTarget, itemId: string): string {
  const slots = Math.min(Math.max(target.slots, 1), MAX_SLOTS);
  const number = Number.parseInt(createHash("sha256").update(itemId).digest("hex").slice(0, 8), 16);
  return resolve(join(target.slotsDir, `wt${(number % slots) + 1}`));
}

export function branchOf(item: WorkItem): string {
  return `customer-zero/${item.id}`;
}

/** Puts the item's branch at `sha` in its slot and returns the slot's folder. */
export async function checkoutItem(deps: CrewDeps, item: WorkItem, sha: string): Promise<string> {
  const dir = slotDir(deps.target, item.id);
  await deps.git.checkoutAt(dir, branchOf(item), sha);
  return dir;
}

export function leadCustomer(item: WorkItem): string {
  return item.customers[0] ?? "";
}

/** What every event about an item says. */
export function pairOf(item: WorkItem): PairData {
  return { templateId: item.caseId, customerId: leadCustomer(item), itemId: item.id };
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
