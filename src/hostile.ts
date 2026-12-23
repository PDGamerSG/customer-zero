// Hostile customers are reported apart from everything else: their findings stay private.
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { runHostileCheck, type HostileRuleFinding } from "./echo/hostile.ts";
import type { LineIdentity, RenderLine, TargetLine } from "./target.ts";

const CONTROL_ID = "ordinary";

export type HostileFinding = Omit<HostileRuleFinding, "rule" | "where"> &
  LineIdentity & {
    rule: HostileRuleFinding["rule"] | "not-checked";
    where: HostileRuleFinding["where"] | null;
  };

export type HostileReport = { passed: number; blockedAtInput: number; findings: HostileFinding[] };

function emailKey({ target, caseId, lang }: TargetLine): string {
  return JSON.stringify([target, caseId, lang]);
}

function identityOf(line: TargetLine): LineIdentity {
  const { target, caseId, template, caller, customerId, lang, templateHash } = line;
  return { target, caseId, template, caller, customerId, lang, templateHash };
}

/** Without an ordinary line every supplied value counts: none can be ruled out. */
function fieldsToCheck(line: TargetLine, ordinary: TargetLine | undefined): [string, string][] {
  return Object.entries(line.values).flatMap(([field, value]): [string, string][] => {
    if (value === null || value.trim() === "" || value === ordinary?.values[field]) return [];
    return [[field, value]];
  });
}

/** Both renders of one email, or why there is nothing to compare. */
function renders(
  line: TargetLine,
  ordinary: TargetLine | undefined,
): { benign: RenderLine["output"]; hostile: RenderLine["output"] } | string {
  if ("error" in line) return "The hostile render failed";
  if (!ordinary) return "The ordinary render is missing";
  if ("error" in ordinary) return "The ordinary render failed";
  return { benign: ordinary.output, hostile: line.output };
}

function checkField(
  line: TargetLine,
  ordinary: TargetLine | undefined,
  field: string,
  value: string,
): HostileFinding[] {
  const identity = identityOf(line);
  const pair = renders(line, ordinary);
  if (typeof pair === "string") {
    const rule = "not-checked";
    return [{ ...identity, rule, field, where: null, evidence: pair, message: pair }];
  }
  const blockedAtInput = line.blockedAtInput?.[field] ?? null;
  return runHostileCheck({ ...pair, value, field, blockedAtInput }).map((found) => ({
    ...found,
    ...identity,
  }));
}

export function inspectHostile(lines: TargetLine[]): HostileReport {
  const controls = new Map(
    lines.filter((line) => line.customerId === CONTROL_ID).map((line) => [emailKey(line), line]),
  );
  const report: HostileReport = { passed: 0, blockedAtInput: 0, findings: [] };
  for (const line of lines.filter(({ customerKind }) => customerKind === "hostile")) {
    const ordinary = controls.get(emailKey(line));
    for (const [field, value] of fieldsToCheck(line, ordinary)) {
      if (line.blockedAtInput?.[field] === true) {
        report.blockedAtInput += 1;
        continue;
      }
      const found = checkField(line, ordinary, field, value);
      if (found.length === 0) report.passed += 1;
      report.findings.push(...found);
    }
  }
  return report;
}

export async function writePrivateFindings(
  dir: string,
  findings: HostileFinding[],
): Promise<void> {
  if (findings.length === 0) return;
  const folder = join(dir, "private");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const content = findings.map((found) => `${JSON.stringify(found)}\n`).join("");
  await appendFile(join(folder, "hostile-findings.jsonl"), content, { mode: 0o600 });
}
