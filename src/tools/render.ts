import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { CaseRender, RenderCases } from "../crew/types.ts";
import { inspect, renderTarget, type TargetConfig, type TargetLine } from "../target.ts";

const STDERR_TAIL_CHARS = 2000;

function toCaseRender(line: TargetLine): CaseRender {
  const { caseId, customerId, lang } = line;
  const body = "error" in line ? { html: "", text: "" } : line.output;
  const findings = inspect([line]).map(({ rule, field, evidence }) => ({ rule, field, evidence }));
  return { caseId, customerId, lang, html: body.html, text: body.text, findings };
}

/** The first wanted (customer, language) without a line, or null. */
function missingLine(lines: TargetLine[], customers: string[], langs: string[]): string | null {
  const found = new Set(lines.map(({ customerId, lang }) => JSON.stringify([customerId, lang])));
  for (const customer of customers) {
    const lang = langs.find((one) => !found.has(JSON.stringify([customer, one])));
    if (lang !== undefined) return `No line for ${customer} in ${lang}`;
  }
  return null;
}

/** Renders a checkout through the target's adapter, for the work items. */
export function createRenderCases(
  config: TargetConfig,
  customersPath: string,
  outDir: string,
): RenderCases {
  return async ({ dir, caseId, customers, langs }) => {
    await mkdir(outDir, { recursive: true });
    const out = resolve(join(outDir, `render-${randomUUID()}.jsonl`));
    const options = { customers, ...(caseId !== null && { cases: [caseId] }) };
    try {
      const target = { ...config, repoPath: dir, langs };
      const { ok, lines, stderr } = await renderTarget(target, customersPath, out, options);
      const problem = ok ? missingLine(lines, customers, langs) : "Rendering failed";
      if (problem !== null) throw new Error(`${problem}: ${stderr.slice(-STDERR_TAIL_CHARS)}`);
      return lines.map((line) => toCaseRender(line));
    } finally {
      await rm(out, { force: true });
    }
  };
}
