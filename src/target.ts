import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isKind, type CustomerKind } from "./customers.ts";
import { runEchoCheck, type Finding, type RuleId } from "./echo/check.ts";
import { splitGraphemes } from "./echo/graphemes.ts";

export {
  inspectHostile,
  writePrivateFindings,
  type HostileFinding,
  type HostileReport,
} from "./hostile.ts";

const TEXT_KEYS = ["name", "repoPath", "nodeBinary", "adapter", "testCommand", "forkRepo", "baseBranch"] as const;
const NODE_PLACEHOLDER = "$TARGET_NODE";
const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const MAX_QUOTE = 160;

export type TargetConfig = Record<(typeof TEXT_KEYS)[number], string> & { langs: string[] };

export type LineIdentity = {
  target: string;
  caseId: string;
  template: string;
  caller: string;
  customerId: string;
  lang: string;
  templateHash: string;
};

type Body = { html: string; text: string };

/** Optional: lines written before these existed stay valid. */
type InputFacts = {
  customerKind?: CustomerKind;
  /** Field to whether the app refuses its value, or null when no rule is known. */
  blockedAtInput?: Record<string, boolean | null>;
};

export type RenderLine = LineIdentity & InputFacts & {
  values: Record<string, string | null>;
  output: Body;
  markerOutput: Body;
  sampleDefaults: string[];
};

export type RenderErrorLine = LineIdentity & InputFacts & {
  values: Record<string, string | null>;
  error: string;
};

export type TargetLine = RenderLine | RenderErrorLine;

export type TargetFinding = Omit<Finding, "rule" | "where"> &
  LineIdentity & {
    rule: RuleId | "render-error" | "rejected-at-input";
    where: Finding["where"] | null;
  };

export type WorkItem = {
  id: string;
  target: string;
  caseId: string;
  template: string;
  caller: string;
  rule: TargetFinding["rule"];
  field: string | null;
  before: string;
  customers: string[];
  langs: string[];
  where: string[];
  occurrences: { customerId: string; lang: string }[];
  /** Customer id to templateHash. */
  templateHashes: Record<string, string>;
};

export type RenderOptions = { timeoutMs?: number; cases?: string[]; customers?: string[] };

export type RenderResult = { ok: boolean; lines: TargetLine[]; stderr: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function readConfig(path: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new Error(`Cannot read target file ${path}`, { cause });
  }
  if (!isRecord(data)) throw new Error(`Target file ${path} must hold an object`);
  return data;
}

function assertConfig(data: Record<string, unknown>, path: string): asserts data is TargetConfig {
  const badKey = TEXT_KEYS.find((key) => !isText(data[key]));
  if (badKey !== undefined) {
    throw new Error(`Target file ${path}: "${badKey}" must be a non-empty string`);
  }
  const { langs } = data;
  if (!Array.isArray(langs) || langs.length === 0 || !langs.every((lang: unknown): lang is string => isText(lang))) {
    throw new Error(`Target file ${path}: "langs" must be a non-empty list of strings`);
  }
}

export function loadTargetConfig(path: string, env: NodeJS.ProcessEnv = process.env): TargetConfig {
  const data = readConfig(path);
  assertConfig(data, path);
  const root = dirname(dirname(resolve(path)));
  const nodeBinary =
    data.nodeBinary === NODE_PLACEHOLDER ? env["TARGET_NODE"] || "node" : data.nodeBinary;
  return {
    ...data,
    nodeBinary,
    repoPath: resolve(root, env["TARGET_REPO"] || data.repoPath),
    adapter: resolve(root, data.adapter),
  };
}

function isBody(value: unknown): value is Body {
  return isRecord(value) && typeof value["html"] === "string" && typeof value["text"] === "string";
}

function isValues(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every((v) => v === null || typeof v === "string");
}

function hasValidInputFacts({ customerKind, blockedAtInput }: Record<string, unknown>): boolean {
  if (customerKind !== undefined && !isKind(customerKind)) return false;
  if (blockedAtInput === undefined) return true;
  return (
    isRecord(blockedAtInput) &&
    Object.values(blockedAtInput).every((v) => v === null || typeof v === "boolean")
  );
}

function isTargetLine(value: unknown): value is TargetLine {
  if (!isRecord(value) || !isValues(value["values"]) || !hasValidInputFacts(value)) return false;
  const identity = ["target", "caseId", "template", "caller", "customerId", "lang", "templateHash"];
  if (!identity.every((key) => typeof value[key] === "string")) return false;
  if ("error" in value) return typeof value["error"] === "string" && !("output" in value);
  const { output, markerOutput, sampleDefaults } = value;
  return (
    isBody(output) &&
    isBody(markerOutput) &&
    Array.isArray(sampleDefaults) &&
    sampleDefaults.every((sample) => typeof sample === "string")
  );
}

function parseLine(text: string): TargetLine | null {
  try {
    const data: unknown = JSON.parse(text);
    return isTargetLine(data) ? data : null;
  } catch {
    return null;
  }
}

async function readLines(path: string): Promise<{ lines: TargetLine[]; problems: string[] }> {
  const lines: TargetLine[] = [];
  const problems: string[] = [];
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    return { lines, problems: [`Cannot read output file: ${String(error)}`] };
  }
  content.split("\n").forEach((text, index) => {
    if (text.trim() === "") return;
    const line = parseLine(text);
    if (line) lines.push(line);
    else problems.push(`Skipped broken line ${index + 1} of the output file`);
  });
  return { lines, problems };
}

type Run = { stderr: string; problem: string | null };

function run(binary: string, args: string[], timeoutMs: number): Promise<Run> {
  const options = {
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    maxBuffer: MAX_OUTPUT_BYTES,
  } as const;
  return new Promise((done) => {
    execFile(binary, args, options, (error, _stdout, stderr) => {
      if (!error) return done({ stderr, problem: null });
      // Only our own timer sets `killed` without an error code of its own.
      const timedOut = error.killed === true && typeof error.code !== "string";
      const problem = timedOut ? `Adapter timed out after ${timeoutMs} ms` : error.message;
      done({ stderr, problem });
    });
  });
}

function adapterArgs(
  config: TargetConfig,
  customersPath: string,
  outFile: string,
  { cases, customers }: RenderOptions,
): string[] {
  const args = [
    resolve(config.adapter),
    "--repo",
    resolve(config.repoPath),
    "--target",
    config.name,
    "--customers",
    resolve(customersPath),
    "--langs",
    config.langs.join(","),
    "--out",
    outFile,
  ];
  if (cases) args.push("--cases", cases.join(","));
  if (customers) args.push("--only-customers", customers.join(","));
  return args;
}

/** Runs the target's adapter and reads the lines it wrote. Never rejects. */
export async function renderTarget(
  config: TargetConfig,
  customersPath: string,
  outFile: string,
  options: RenderOptions = {},
): Promise<RenderResult> {
  try {
    const out = resolve(outFile);
    await rm(out, { force: true });
    const args = adapterArgs(config, customersPath, out, options);
    const { stderr, problem } = await run(
      config.nodeBinary,
      args,
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const { lines, problems } = await readLines(out);
    const reasons = problem === null ? problems : [problem, ...problems];
    return {
      ok: reasons.length === 0,
      lines,
      stderr: [stderr, ...reasons].filter((part) => part !== "").join("\n"),
    };
  } catch (error) {
    return { ok: false, lines: [], stderr: `Cannot run the adapter: ${String(error)}` };
  }
}

function identityOf(line: TargetLine): LineIdentity {
  const { target, caseId, template, caller, customerId, lang, templateHash } = line;
  return { target, caseId, template, caller, customerId, lang, templateHash };
}

function inspectLine(line: TargetLine): TargetFinding[] {
  const identity = identityOf(line);
  if ("error" in line) {
    const [evidence = ""] = line.error.split(/\r?\n/, 1);
    const message = "The template failed to render";
    return [{ ...identity, rule: "render-error", field: null, where: null, evidence, message }];
  }
  const { caseId, customerId, values, markerOutput, output, sampleDefaults } = line;
  const input = { templateId: caseId, customerId, values, markerOutput, output, sampleDefaults };
  return runEchoCheck(input).map((found) => ({ ...found, ...identity }));
}

function rejectedAtInput(line: TargetLine): TargetFinding[] {
  const identity = identityOf(line);
  return Object.entries(line.values).flatMap(([field, value]) => {
    // Refusing an empty name is right.
    if (line.blockedAtInput?.[field] !== true || !isText(value)) return [];
    const rule = "rejected-at-input";
    const message = `The app refuses this value of ${field}`;
    return [{ ...identity, rule, field, where: null, evidence: value, message }];
  });
}

/** Hostile lines are left to `inspectHostile`, so nothing about them reaches the work items. */
export function inspect(lines: TargetLine[]): TargetFinding[] {
  return lines
    .filter(({ customerKind }) => customerKind !== "hostile")
    .flatMap((line) => [...inspectLine(line), ...rejectedAtInput(line)]);
}

/** Code-unit order: unlike localeCompare, it only ties on identical strings. */
export function compareText(first: string, second: string): number {
  if (first === second) return 0;
  return first < second ? -1 : 1;
}

function compareKeys(first: string[], second: string[]): number {
  return first.reduce(
    (order, key, index) => order || compareText(key, second[index] ?? ""),
    0,
  );
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort(compareText);
}

/** English first, then a fixed order that does not depend on the input. */
function compareFindings(first: TargetFinding, second: TargetFinding): number {
  const keys = (found: TargetFinding): string[] => [
    found.lang === "en" ? "0" : "1",
    found.lang,
    found.customerId,
    found.where ?? "",
    found.evidence,
    found.templateHash,
    found.template,
    found.caller,
  ];
  return compareKeys(keys(first), keys(second));
}

function quote(text: string): string {
  let short = "";
  for (const grapheme of splitGraphemes(text)) {
    if (short.length + grapheme.length > MAX_QUOTE) break;
    short += grapheme;
  }
  return short;
}

function uniqueOccurrences(findings: TargetFinding[]): WorkItem["occurrences"] {
  const byKey = new Map(
    findings.map(({ customerId, lang }) => [
      JSON.stringify([customerId, lang]),
      { customerId, lang },
    ]),
  );
  return [...byKey.values()].sort((a, b) =>
    compareKeys([a.customerId, a.lang], [b.customerId, b.lang]),
  );
}

function toWorkItem(key: string, findings: TargetFinding[]): WorkItem {
  const ordered = [...findings].sort(compareFindings);
  // Map.groupBy never makes an empty group.
  const first = ordered[0] as TargetFinding;
  const { target, caseId, template, caller, rule, field } = first;
  const customers = sortedUnique(ordered.map(({ customerId }) => customerId));
  const hashFor = (id: string): string =>
    ordered.find(({ customerId }) => customerId === id)?.templateHash ?? "";
  return {
    id: createHash("sha256").update(key).digest("hex").slice(0, 16),
    target,
    caseId,
    template,
    caller,
    rule,
    field,
    before: quote(first.evidence),
    customers,
    langs: sortedUnique(ordered.map(({ lang }) => lang)),
    where: sortedUnique(ordered.flatMap(({ where }) => where ?? [])),
    occurrences: uniqueOccurrences(ordered),
    templateHashes: Object.fromEntries(customers.map((id) => [id, hashFor(id)])),
  };
}

export function groupFindings(findings: TargetFinding[]): WorkItem[] {
  const groups = Map.groupBy(findings, ({ target, caseId, rule, field }) =>
    JSON.stringify([target, caseId, rule, field]),
  );
  return Array.from(groups, ([key, group]) => toWorkItem(key, group)).sort((a, b) =>
    compareKeys([a.caseId, a.rule, a.field ?? "", a.target], [b.caseId, b.rule, b.field ?? "", b.target]),
  );
}
