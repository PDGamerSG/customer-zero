// `recount-cli.ts <run folder> [--min-hours 6]`: checks a night from its log alone.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { recountRun, renderRecount } from "./recount.ts";
import { readRunLog } from "./runlog.ts";

const USAGE = "Usage: node src/recount-cli.ts <run folder> [--min-hours 6]";
const DEFAULT_MIN_HOURS = "6";

type Call = { folder: string; minHours: number };

function readCall(args: string[]): Call {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { "min-hours": { type: "string", default: DEFAULT_MIN_HOURS } },
  });
  const [folder, ...extra] = positionals;
  if (folder === undefined || extra.length > 0) throw new Error("Give exactly one run folder");
  const given = values["min-hours"];
  const minHours = Number(given);
  if (given.trim() === "" || !Number.isFinite(minHours) || minHours < 0) {
    throw new Error(`--min-hours must be a number of hours, not "${given}"`);
  }
  return { folder, minHours };
}

/** Prints the recount and returns the exit code. */
function recount({ folder, minHours }: Call): number {
  const logPath = join(folder, "night.jsonl");
  if (!existsSync(logPath)) throw new Error(`No run log at ${logPath}`);
  const reportPath = join(folder, "report.md");
  const report = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : null;
  const result = recountRun(readRunLog(logPath), report, minHours);
  process.stdout.write(renderRecount(result));
  return result.checks.every(({ ok }) => ok) ? 0 : 1;
}

function main(args: string[]): number {
  try {
    return recount(readCall(args));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n${USAGE}\n`);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
