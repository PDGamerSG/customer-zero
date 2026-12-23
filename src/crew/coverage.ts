import type { GateCondition, UncoveredFile, UncoveredLine } from "../tools/sonar.ts";

const COVERAGE_METRICS = new Set(["new_coverage", "new_line_coverage", "new_branch_coverage"]);
const UNKNOWN = "- a branch of the changed code is not run by any test";

function failedMetrics(conditions: GateCondition[]): string[] {
  return conditions.filter(({ status }) => status === "ERROR").map(({ metric }) => metric);
}

export function hasCoverageFailure(conditions: GateCondition[]): boolean {
  return failedMetrics(conditions).some((metric) => COVERAGE_METRICS.has(metric));
}

/** True when coverage is all the gate refuses; an open issue it does not refuse changes nothing. */
export function onlyCoverageFails(conditions: GateCondition[]): boolean {
  const failed = failedMetrics(conditions);
  return failed.length > 0 && failed.every((metric) => COVERAGE_METRICS.has(metric));
}

function lineText(path: string, { line, lineHits, conditions, coveredConditions }: UncoveredLine): string {
  const where = `- ${path}:${line}`;
  if (lineHits === 0) return `${where} the line is not run by any test`;
  const missed = conditions - coveredConditions;
  return `${where} ${missed} of ${conditions} branches ${missed === 1 ? "is" : "are"} not run by any test`;
}

function fileText({ path, lines, conditions, uncovered }: UncoveredFile): string[] {
  if (uncovered.length > 0) return uncovered.map((one) => lineText(path, one));
  return [`- ${path}: ${lines} new lines and ${conditions} new branches are not run by any test`];
}

export function uncoveredText(files: UncoveredFile[]): string[] {
  return files.length === 0 ? [UNKNOWN] : files.flatMap(fileText);
}
