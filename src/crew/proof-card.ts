import { collapseWhitespace } from "../echo/window.ts";
import { escapeCell } from "../markdown.ts";
import type { CheckLine, Spend } from "./types.ts";

export type GateState = "waiting" | "passed" | "failed";

export type ProofCardData = Spend & {
  title: string;
  caseId: string;
  template: string;
  caller: string;
  customers: string[];
  langs: string[];
  before: string;
  after: string;
  reason: string;
  file: string;
  line: number;
  checks: CheckLine[];
  gate: GateState;
  commitSha: string;
};

const GATE_TEXT: Record<GateState, string> = {
  waiting: "waiting",
  // A pull request's analysis lists new issues only, so this claims nothing about old ones.
  passed: "passed, no new issues on this pull request,",
  failed: "failed",
};

/** A zero-width space after "@" keeps GitHub from notifying anyone. */
function noMentions(text: string): string {
  return text.replace(/@(?=\w)/g, "@\u200b");
}

/** Outside text on one line, so it cannot start markup of its own. */
function plain(text: string): string {
  return noMentions(collapseWhitespace(text).trim()).replaceAll("<", "&lt;");
}

function codeBlock(text: string): string[] {
  const runs = text.match(/`+/g) ?? [];
  const longest = Math.max(2, ...runs.map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return [fence, text, fence];
}

function checkRow({ name, result }: CheckLine): string {
  return `| ${escapeCell(noMentions(name))} | ${escapeCell(noMentions(result))} |`;
}

/** The body of a pull request. */
export function renderProofCard(data: ProofCardData): string {
  const cost = data.costUsd === null ? "unknown" : `$${data.costUsd.toFixed(4)}`;
  const lines = [
    `# ${plain(data.title)}`,
    "",
    `- Case: ${plain(data.caseId)}`,
    `- Template: ${plain(data.template)}`,
    `- Caller: ${plain(data.caller)}`,
    `- Customers: ${plain(data.customers.join(", "))}`,
    `- Languages: ${plain(data.langs.join(", "))}`,
    "",
    "## Before",
    "",
    ...codeBlock(data.before),
    "",
    "## After",
    "",
    ...codeBlock(data.after),
    "",
    "## Why this is a defect",
    "",
    plain(data.reason),
    "",
    `Where the value is lost: ${plain(`${data.file}:${data.line}`)}`,
    "",
    "## Checks",
    "",
    "| Check | Result |",
    "| --- | --- |",
    ...data.checks.map(checkRow),
    "",
    "## Quality gate",
    "",
    `${GATE_TEXT[data.gate]} at commit ${plain(data.commitSha)}`,
    "",
    "## Record",
    "",
    `- Agent sessions: ${plain(data.sessions.join(", ")) || "none recorded"}`,
    `- Cost: ${cost}`,
  ];
  return `${lines.join("\n")}\n`;
}
