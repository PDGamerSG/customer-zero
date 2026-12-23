import type { Complaint } from "./complaints.ts";
import { needsYouEntries, oneLine, readable } from "./report-needs-you.ts";
import type { HourRow, Plug } from "./report-night.ts";
import { renderReportMarkdown, type ReportData, type ReportDetails } from "./report.ts";

export type ReportEmail = { subject: string; html: string; text: string };

export type ReportEmailInput = {
  runId: string;
  data: ReportData;
  details: ReportDetails;
  complaints: Complaint[];
  plugs: Plug[];
  hours: HourRow[];
};

/** A labelled fact; the label is ours, the value may be outside text. */
type Fact = { label: string; value: string; link?: boolean };

/** Both parts are written from one list of blocks, so they hold the same facts in the same order. */
type Block =
  | { kind: "title" | "heading" | "line"; text: string }
  | { kind: "card"; facts: Fact[] }
  | { kind: "table"; headings: string[]; rows: string[][] };

const ACCENT = "#1f5fbf";
const INK = "#1a1a1a";
const CELL = "border:1px solid #d0d0d0;padding:4px 6px;text-align:left;vertical-align:top";
const INVENTED = "The customers are invented. Every quote is from an email the crew rendered tonight.";

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function verdict({ fixed, needsYou, wrong }: ReportDetails): string {
  return [
    counted(fixed.length, "fix merged", "fixes merged"),
    counted(needsYou.length, "needs you", "need you"),
    `${counted(wrong.length, "thing", "things")} went wrong`,
  ].join(", ");
}

function greeting(readerName: string | null): string {
  const name = oneLine(readerName ?? "");
  return name === "" ? "Good morning." : `Good morning, ${name}.`;
}

function line(text: string): Block {
  return { kind: "line", text };
}

function section(title: string, blocks: Block[], empty: string): Block[] {
  return [{ kind: "heading", text: title }, ...(blocks.length > 0 ? blocks : [line(empty)])];
}

function needsYouBlocks({ needsYou }: ReportDetails): Block[] {
  const entries = needsYouEntries(needsYou);
  const items = entries.map(({ text }) => line(text));
  if (entries.length < needsYou.length) {
    const groups = counted(entries.length, "group", "groups");
    items.unshift(line(`${counted(needsYou.length, "item", "items")}, in ${groups}.`));
  }
  return section("Needs you", items, "Nothing needs you.");
}

function wrongBlocks({ wrong }: ReportDetails): Block[] {
  const items = wrong.map(({ line: at, what, detail }) => line(`Log line ${at}. ${what}: ${readable(detail)}`));
  return section("What went wrong tonight", items, "Nothing went wrong that we know of.");
}

function complaintCard(complaint: Complaint): Block {
  const { customer, templateId, sentence, after, prUrl, gate } = complaint;
  return {
    kind: "card",
    facts: [
      { label: "From", value: customer },
      { label: "About", value: templateId },
      { label: "Complaint", value: oneLine(sentence) },
      { label: "The email now says", value: oneLine(after) },
      { label: "Pull request", value: oneLine(prUrl), link: true },
      { label: "Gate and commit", value: oneLine(gate) },
    ],
  };
}

function complaintBlocks(complaints: Complaint[]): Block[] {
  const cards = complaints.length > 0 ? complaints.map((complaint) => complaintCard(complaint)) : [line("No complaints: no fix was merged.")];
  return [{ kind: "heading", text: "Complaints received overnight" }, line(INVENTED), ...cards];
}

function plugCard({ time, cut, kept, ranAgain }: Plug): Block {
  const facts: Fact[] = [
    { label: "Resumed at", value: time },
    { label: "Step that was cut", value: cut ?? "no step was running" },
    { label: "Steps that were kept", value: kept.join(", ") || "none" },
  ];
  if (cut !== null) facts.push({ label: "The cut step ran again", value: ranAgain ? "yes" : "no" });
  return { kind: "card", facts };
}

function plugBlocks(plugs: Plug[]): Block[] {
  if (plugs.length === 0) return [];
  return [{ kind: "heading", text: "When the plug was pulled" }, ...plugs.map((plug) => plugCard(plug))];
}

function hourBlocks(hours: HourRow[]): Block[] {
  const checked = hours.some((row) => row.checked);
  const headings = ["Hour", checked ? "Emails checked" : "Emails rendered", "Fixes merged", "Restarts"];
  const rows = hours.map(({ hour, emails, merged, restarts }) => [
    hour,
    String(emails),
    String(merged),
    String(restarts),
  ]);
  const table: Block[] = rows.length > 0 ? [{ kind: "table", headings, rows }] : [];
  if (checked) {
    table.push(line("One email for one customer counts as one, in all its languages. Each pass counts it again."));
  }
  return section("The night, hour by hour", table, "No hours were logged.");
}

/** Taken from report.md itself, so the two cannot disagree. */
function numberBlocks({ runId, data, details }: ReportEmailInput): Block[] {
  const [, numbers = ""] = renderReportMarkdown(data, details).split("\n## Numbers\n\n");
  // All zeros means the ledger was not read, so there is nothing true to say about it.
  const noLedger = Object.values(data.ledger).every((count) => count === 0);
  const lines = numbers
    .split("\n")
    .filter((text) => text !== "" && !(noLedger && text.startsWith("- Ledger:")))
    .map((text) => (text.startsWith("  - ") ? `Findings of rule ${text.slice(4)}` : text.slice(2)));
  return section("Numbers", [`Run: ${runId}`, ...lines].map((text) => line(text)), "");
}

function blocksOf(input: ReportEmailInput, readerName: string | null, selfCheck: string | null): Block[] {
  const { details, complaints, plugs, hours } = input;
  return [
    { kind: "title", text: verdict(details) },
    line(greeting(readerName)),
    ...needsYouBlocks(details),
    ...wrongBlocks(details),
    ...complaintBlocks(complaints),
    ...plugBlocks(plugs),
    ...hourBlocks(hours),
    ...numberBlocks(input),
    ...(selfCheck === null ? [] : [line(selfCheck)]),
  ];
}

function textOf(block: Block): string {
  if (block.kind === "card") {
    return ["", ...block.facts.map(({ label, value }) => `${label}: ${value}`)].join("\n");
  }
  if (block.kind === "table") {
    return [block.headings, ...block.rows].map((cells) => cells.join(" | ")).join("\n");
  }
  return block.kind === "heading" ? `\n${block.text}` : block.text;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function factHtml({ label, value, link }: Fact): string {
  const shown = escapeHtml(value);
  // Only a web address becomes a link: a log could hold any text here.
  const linked = link && value.startsWith("https://");
  const body = linked ? `<a href="${shown}" style="color:${ACCENT}">${shown}</a>` : shown;
  return `<p style="margin:2px 0"><strong>${escapeHtml(label)}:</strong> ${body}</p>`;
}

function rowHtml(tag: "th" | "td", cells: string[]): string {
  // The body lets long values break anywhere; a heading is our own short words, kept whole.
  const style = tag === "th" ? `${CELL};overflow-wrap:normal` : CELL;
  const inner = cells.map((cell) => `<${tag} style="${style}">${escapeHtml(cell)}</${tag}>`);
  return `<tr>${inner.join("")}</tr>`;
}

function htmlOf(block: Block): string {
  if (block.kind === "card") {
    const style = `border-left:3px solid ${ACCENT};padding:4px 0 4px 10px;margin:12px 0`;
    return `<div style="${style}">${block.facts.map((fact) => factHtml(fact)).join("")}</div>`;
  }
  if (block.kind === "table") {
    const rows = [rowHtml("th", block.headings), ...block.rows.map((cells) => rowHtml("td", cells))];
    return `<table style="width:100%;border-collapse:collapse;font-size:13px">${rows.join("")}</table>`;
  }
  const text = escapeHtml(block.text);
  if (block.kind === "title") return `<h1 style="font-size:20px;color:${ACCENT}">${text}</h1>`;
  if (block.kind === "heading") {
    return `<h2 style="font-size:16px;color:${ACCENT};margin:24px 0 8px">${text}</h2>`;
  }
  return `<p style="margin:6px 0">${text}</p>`;
}

function htmlPage(title: string, blocks: Block[]): string {
  const style =
    `margin:0 auto;max-width:600px;padding:16px;background:#ffffff;color:${INK};` +
    "font-family:Arial,sans-serif;font-size:14px;line-height:1.5;overflow-wrap:anywhere";
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    "</head>",
    `<body style="${style}">`,
    ...blocks.map((block) => htmlOf(block)),
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** Every text in the email that the crew, an agent or the log wrote, as the email shows it. */
export function quotedTexts({ details, complaints }: ReportEmailInput): string[] {
  const quoted = [
    ...needsYouEntries(details.needsYou).map(({ reason }) => reason),
    ...details.wrong.map(({ detail }) => readable(detail)),
    ...complaints.flatMap(({ sentence, after }) => [oneLine(sentence), oneLine(after)]),
  ];
  return quoted.filter((text) => text !== "");
}

export function renderReportEmail(
  input: ReportEmailInput,
  readerName: string | null,
  selfCheck: string | null,
): ReportEmail {
  const subject = verdict(input.details);
  const blocks = blocksOf(input, readerName, selfCheck);
  const text = `${blocks.map((block) => textOf(block)).join("\n")}\n`;
  return { subject, html: htmlPage(subject, blocks), text };
}
