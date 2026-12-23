import type { WorkItem } from "../target.ts";
import { addSpend } from "./item.ts";
import { renderProofCard, type GateState } from "./proof-card.ts";
import type { BuiltItem, CrewDeps, PublishedItem, Spend } from "./types.ts";

export function titleOf({ rule, caseId }: WorkItem): string {
  return `fix: ${rule.replaceAll("-", " ")} in ${caseId}`;
}

export type CardState = { gate: GateState; commitSha: string; extra: Spend[] };

export function cardOf(item: WorkItem, results: BuiltItem, state: CardState): string {
  const { judge, prove, fix, verify } = results;
  const { gate, commitSha, extra } = state;
  return renderProofCard({
    title: titleOf(item),
    caseId: item.caseId,
    template: item.template,
    caller: item.caller,
    customers: item.customers,
    langs: item.langs,
    before: verify.before,
    after: verify.after,
    reason: judge.reason,
    file: judge.file,
    line: judge.line,
    checks: verify.checks,
    gate,
    commitSha,
    ...addSpend(judge, prove, fix, verify, ...extra),
  });
}

export async function refreshCard(
  deps: CrewDeps,
  item: WorkItem,
  results: PublishedItem,
  state: CardState,
): Promise<void> {
  await deps.github.updateBody(results.publish.prNumber, cardOf(item, results, state));
}
