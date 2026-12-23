import type { StatusCounts } from "./ledger.ts";
import { escapeCell } from "./markdown.ts";
import type {
  EventKind,
  GateResultData,
  HostileCheckedData,
  LoggedEvent,
  PairData,
} from "./runlog.ts";

/** A longer silence than this is a pause, not work. */
const MAX_WORK_GAP_MS = 5 * 60 * 1000;
const NOT_RECORDED = "not recorded";

export type ReportData = {
  templates: number;
  customers: number;
  pairsRendered: number;
  clean: number;
  findingsByRule: Record<string, number>;
  fixesMerged: number;
  fixesFailed: number;
  fixesRejectedByGate: number;
  parked: number;
  /** The rows of "Needs you": parked items grouped by customer and reason. */
  needsYou: number;
  restarts: number;
  workingMs: number;
  costUsd: number;
  fixResultsWithoutCost: number;
  ledger: StatusCounts;
  /** From the last hostile check; left out when there was none. */
  hostile?: HostileCheckedData;
};

export type FixRow = PairData & {
  before: string;
  after: string;
  prUrl: string;
  gate: string;
};

export type ParkedRow = PairData & { reason: string };

export type NeedsYouGroup = { count: number; customerId: string; reason: string; templates: string[] };

export type Problem = { line: number; what: string; detail: string };

export type ReportDetails = { fixed: FixRow[]; needsYou: ParkedRow[]; wrong: Problem[] };

type EventOf<K extends EventKind> = Extract<LoggedEvent, { kind: K }>;

export function ofKind<K extends EventKind>(events: LoggedEvent[], kind: K): EventOf<K>[] {
  return events.filter((event): event is EventOf<K> => event.kind === kind);
}

function pairKey({ templateId, customerId }: PairData): string {
  return JSON.stringify([templateId, customerId]);
}

/** A pair, and the work item on it: what a fix, gate, merge or parking belongs to. */
export function itemKey(data: PairData): string {
  return JSON.stringify([pairKey(data), data.itemId]);
}

/** The latest data for each pair, so a step logged again after a restart counts once. */
function latestByPair<T extends PairData>(events: { data: T }[]): Map<string, T> {
  return new Map(events.map(({ data }) => [pairKey(data), data]));
}

/** Each pull request's first pr-merged event, so a merge logged again counts once. */
function firstMerges(events: LoggedEvent[]): EventOf<"pr-merged">[] {
  const merges = new Map<string, EventOf<"pr-merged">>();
  for (const event of ofKind(events, "pr-merged")) {
    const key = JSON.stringify([itemKey(event.data), event.data.prUrl]);
    if (!merges.has(key)) merges.set(key, event);
  }
  return [...merges.values()];
}

/** A gate that was not asked has rejected nothing. */
function isRejection({ passed, skipped }: GateResultData): boolean {
  return !passed && !skipped;
}

function gateText(gate: GateResultData | undefined): string {
  if (!gate) return NOT_RECORDED;
  if (gate.skipped) return `not checked ${gate.commitSha}`;
  return `${gate.passed ? "passed" : "failed"} ${gate.commitSha}`;
}

/** Items the gate refused and that were not merged later, however often each was refused. */
function rejectedByGate(events: LoggedEvent[]): number {
  const rejected = new Map(
    ofKind(events, "gate-result")
      .filter(({ data }) => isRejection(data))
      .map(({ data, line }) => [itemKey(data), line]),
  );
  for (const { data, line } of ofKind(events, "pr-merged")) {
    const key = itemKey(data);
    if (line > (rejected.get(key) ?? line)) rejected.delete(key);
  }
  return rejected.size;
}

/** The pairs still waiting for a person: no merge was logged after they were last parked. */
function stillParked(events: LoggedEvent[]): ParkedRow[] {
  const parked = new Map(ofKind(events, "parked").map((event) => [itemKey(event.data), event]));
  for (const { data, line } of ofKind(events, "pr-merged")) {
    const key = itemKey(data);
    const last = parked.get(key);
    if (last && line > last.line) parked.delete(key);
  }
  return [...parked.values()].map(({ data }) => data);
}

/** One group for each customer and reason, in the order they were first parked. */
export function groupParked(rows: ParkedRow[]): NeedsYouGroup[] {
  const groups = Map.groupBy(rows, ({ customerId, reason }) => JSON.stringify([customerId, reason]));
  return Array.from(groups.values(), (group) => {
    const [{ customerId, reason }] = group as [ParkedRow, ...ParkedRow[]];
    const templates = [...new Set(group.map(({ templateId }) => templateId))];
    templates.sort((first, second) => first.localeCompare(second, "en"));
    return { count: group.length, customerId, reason, templates };
  });
}

function countRules(events: LoggedEvent[]): Record<string, number> {
  const unique = new Map(
    ofKind(events, "finding").map(({ data }) => {
      const { rule, field, where } = data;
      return [JSON.stringify([pairKey(data), rule, field, where]), rule];
    }),
  );
  const counts: Record<string, number> = {};
  for (const rule of unique.values()) counts[rule] = (counts[rule] ?? 0) + 1;
  return counts;
}

function workingTime(events: LoggedEvent[]): number {
  const times = events.map(({ ts }) => Date.parse(ts));
  return times.reduce((total, time, index) => {
    const gap = time - (times[index - 1] ?? time);
    return gap > 0 && gap < MAX_WORK_GAP_MS ? total + gap : total;
  }, 0);
}

export function buildReportData(events: LoggedEvent[], ledgerCounts: StatusCounts): ReportData {
  const rendered = latestByPair(ofKind(events, "pair-rendered"));
  const pairs = [...rendered.values()];
  const results = ofKind(events, "fix-result").map(({ data }) => data);
  const costs = results.map(({ cost_usd }) => cost_usd).filter((cost) => Number.isFinite(cost));
  const judged = ofKind(events, "verdict").map(({ data }) => data.cost_usd ?? 0);
  const hostile = ofKind(events, "hostile-checked").at(-1)?.data;
  const parked = stillParked(events);
  return {
    ...(hostile && { hostile }),
    templates: new Set(pairs.map(({ templateId }) => templateId)).size,
    customers: new Set(pairs.map(({ customerId }) => customerId)).size,
    pairsRendered: rendered.size,
    clean: latestByPair(ofKind(events, "pair-clean")).size,
    findingsByRule: countRules(events),
    fixesMerged: firstMerges(events).length,
    fixesFailed: results.filter(({ ok }) => !ok).length,
    fixesRejectedByGate: rejectedByGate(events),
    parked: parked.length,
    needsYou: groupParked(parked).length,
    restarts: ofKind(events, "run-resume").length,
    workingMs: workingTime(events),
    costUsd: [...costs, ...judged].reduce<number>((total, cost) => total + (cost ?? 0), 0),
    fixResultsWithoutCost: results.length - costs.length,
    ledger: ledgerCounts,
  };
}

function fixRows(events: LoggedEvent[]): FixRow[] {
  const succeeded = ofKind(events, "fix-result").filter(({ data }) => data.ok);
  const gates = ofKind(events, "gate-result");
  return firstMerges(events).map(({ data: merge, line }) => {
    const { templateId, customerId, prUrl } = merge;
    const key = itemKey(merge);
    const earlier = (event: { data: PairData; line: number }) =>
      event.line < line && itemKey(event.data) === key;
    const fix = succeeded.findLast((event) => earlier(event))?.data;
    const gate = gates.findLast((event) => earlier(event))?.data;
    return {
      templateId,
      customerId,
      before: fix?.before ?? NOT_RECORDED,
      after: fix?.after ?? NOT_RECORDED,
      prUrl,
      gate: gateText(gate),
    };
  });
}

function problemOf(event: LoggedEvent): Problem | null {
  const { line } = event;
  if (event.kind === "run-resume") {
    return { line, what: "Restart", detail: "The run was resumed" };
  }
  if (event.kind === "fix-result" && !event.data.ok) {
    const { templateId, customerId, error } = event.data;
    const detail = `${templateId} / ${customerId}: ${error ?? NOT_RECORDED}`;
    return { line, what: "Failed fix", detail };
  }
  if (event.kind === "gate-result" && isRejection(event.data)) {
    const { templateId, customerId, commitSha, detail } = event.data;
    const reason = detail ?? NOT_RECORDED;
    const text = `${templateId} / ${customerId} at ${commitSha}: ${reason}`;
    return { line, what: "Gate rejection", detail: text };
  }
  if (event.kind === "crew-error") {
    const { where, message } = event.data;
    return { line, what: "Crew error", detail: `${where}: ${message}` };
  }
  return null;
}

/** The rows of the report. skippedLines is what readRunLog could not read. */
export function buildReportDetails(
  events: LoggedEvent[],
  skippedLines: number[] = [],
): ReportDetails {
  const unreadable = skippedLines.map((line) => ({
    line,
    what: "Unreadable log line",
    detail: "Cut off, so its event is not counted",
  }));
  const problems = events.map((event) => problemOf(event)).filter((problem) => problem !== null);
  return {
    fixed: fixRows(events),
    needsYou: stillParked(events),
    wrong: [...problems, ...unreadable].sort((first, second) => first.line - second.line),
  };
}

function row(cells: string[]): string {
  return `| ${cells.join(" | ")} |`;
}

function table(headings: string[], rows: string[][]): string[] {
  if (rows.length === 0) return ["None (0)."];
  const divider = headings.map(() => "---");
  return [row(headings), row(divider), ...rows.map((cells) => row(cells.map((text) => escapeCell(text))))];
}

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${seconds % 60}s`;
}

function formatMoney(data: ReportData): string {
  const total = data.costUsd.toFixed(4);
  return `$${total} (fix results with no cost recorded: ${data.fixResultsWithoutCost})`;
}

function totalFindings(data: ReportData): number {
  return Object.values(data.findingsByRule).reduce((total, count) => total + count, 0);
}

export function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function summaryLines(data: ReportData): string[] {
  return [
    `- Pairs rendered: ${data.pairsRendered}, clean: ${data.clean}, findings: ${totalFindings(data)}.`,
    `- Fixes merged: ${data.fixesMerged}, ${data.needsYou} ${plural(data.needsYou, "thing needs", "things need")} you.`,
    `- Failed fixes: ${data.fixesFailed}, gate rejections: ${data.fixesRejectedByGate}, restarts: ${data.restarts}, spent: ${formatMoney(data)}.`,
  ];
}

type CauseCounts = Extract<HostileCheckedData, { heldCauses: number }>;

/** The report and the recount both say this. */
export function hostileSentence({ passed, blockedAtInput, heldCauses }: CauseCounts): string {
  const kinds = plural(heldCauses, "kind", "kinds");
  return `${passed + blockedAtInput} hostile checks passed, ${heldCauses} ${kinds} of finding held for private review`;
}

function hostileLines({ hostile }: ReportData): string[] {
  if (!hostile) return [];
  if ("heldCauses" in hostile) return [`- ${hostileSentence(hostile)}`];
  const { passed, heldForReview } = hostile;
  return [`- ${passed} hostile checks passed, ${heldForReview} held for private review`];
}

function numberLines(data: ReportData): string[] {
  const rules = Object.entries(data.findingsByRule)
    .sort(([first], [second]) => first.localeCompare(second, "en"))
    .map(([rule, count]) => `  - ${rule}: ${count}`);
  const { clean, fixed, parked, rejected } = data.ledger;
  return [
    `- Templates: ${data.templates}`,
    `- Customers: ${data.customers}`,
    `- Pairs rendered: ${data.pairsRendered}`,
    `- Clean: ${data.clean}`,
    `- Findings: ${totalFindings(data)}`,
    ...rules,
    `- Fixes merged: ${data.fixesMerged}`,
    `- Failed fixes: ${data.fixesFailed}`,
    `- Fixes rejected by the gate: ${data.fixesRejectedByGate}`,
    `- Parked for a person: ${data.parked}`,
    `- Restarts seen: ${data.restarts}`,
    `- True working time: ${formatDuration(data.workingMs)}`,
    `- Money spent: ${formatMoney(data)}`,
    `- Ledger: clean ${clean}, fixed ${fixed}, parked ${parked}, rejected ${rejected}`,
    ...hostileLines(data),
  ];
}

function section(title: string, lines: string[]): string {
  return [`## ${title}`, "", ...lines].join("\n");
}

export function renderReportMarkdown(data: ReportData, details: ReportDetails): string {
  const fixed = details.fixed.map((fix) => [
    fix.templateId,
    fix.customerId,
    fix.before,
    fix.after,
    fix.prUrl,
    fix.gate,
  ]);
  const needsYou = groupParked(details.needsYou).map(({ count, customerId, reason, templates }) => [
    String(count),
    customerId,
    reason,
    templates.join(", "),
  ]);
  const wrong = details.wrong.map(({ line, what, detail }) => [String(line), what, detail]);
  const parts = [
    ["# Morning report", "", ...summaryLines(data)].join("\n"),
    section(
      "Fixed and merged",
      table(["Template", "Customer", "Before", "After", "Pull request", "Gate and commit"], fixed),
    ),
    section("Needs you", table(["Count", "Customer", "Reason", "Templates"], needsYou)),
    section("Found nothing", [`Clean pairs: ${data.clean}`]),
    section("What went wrong tonight", table(["Log line", "What", "Detail"], wrong)),
    section("Numbers", numberLines(data)),
  ];
  return `${parts.join("\n\n")}\n`;
}
