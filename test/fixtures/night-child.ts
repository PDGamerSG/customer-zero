// A stand-in night driver for the supervisor test: `night-child.ts --state <dir> --runs <dir>`.
// The first start runs a fix that never ends; the second one finishes the night.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createRunLog } from "../../src/runlog.ts";

const { values } = parseArgs({ options: { state: { type: "string" }, runs: { type: "string" } } });
const stateDir = values.state ?? "";
const runDir = join(values.runs ?? "", "real-night");
const runFile = join(stateDir, "run.json");
const resumed = existsSync(runFile);
const startedAt = resumed
  ? (JSON.parse(readFileSync(runFile, "utf8")) as { startedAt: string }).startedAt
  : new Date().toISOString();
const run = { runId: "real-night", pid: process.pid, startedAt, status: "running" };

mkdirSync(stateDir, { recursive: true });
writeFileSync(runFile, JSON.stringify(run));
// createRunLog names the file after its second argument.
const log = createRunLog(runDir, "night");

if (resumed) {
  log.event("run-resume", {});
  log.event("run-end", {});
} else {
  log.event("step-start", { itemId: "item-1", stepId: "fix", epochId: "epoch-1" });
  // Ends by itself in case nobody kills it.
  setTimeout(() => process.exit(9), 30_000);
}
