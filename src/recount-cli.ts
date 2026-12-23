// `recount-cli.ts <run folder> [--min-hours 6] [--json]`: checks a night from its log alone.
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { loadCustomers } from "./customers.ts";
import { recountRun, renderRecount } from "./recount.ts";
import { readRunLog } from "./runlog.ts";
import { pathInside } from "./safe-path.ts";

const USAGE = "Usage: node src/recount-cli.ts <run folder> [--min-hours 6] [--json]";
const DEFAULT_MIN_HOURS = "6";
const PROJECT_DIR = dirname(import.meta.dirname);
const CUSTOMERS_PATH = join(PROJECT_DIR, "customers", "customers.json");

type Call = { folder: string; minHours: number; json: boolean };

function readCall(args: string[]): Call {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "min-hours": { type: "string", default: DEFAULT_MIN_HOURS },
      json: { type: "boolean", default: false },
    },
  });
  const [folder, ...extra] = positionals;
  if (folder === undefined || extra.length > 0) throw new Error("Give exactly one run folder");
  const given = values["min-hours"];
  const minHours = Number(given);
  if (given.trim() === "" || !Number.isFinite(minHours) || minHours < 0) {
    throw new Error(`--min-hours must be a number of hours, not "${given}"`);
  }
  return { folder, minHours, json: values.json };
}

/** The real path, refused when it leads outside the folders a run may be read from. */
function checked(path: string): string {
  return pathInside(path, [process.cwd(), dirname(PROJECT_DIR), tmpdir()]);
}

function hostileIds(): string[] {
  const hostile = loadCustomers(CUSTOMERS_PATH).filter(({ kind }) => kind === "hostile");
  return hostile.map(({ id }) => id);
}

/** Prints the recount and returns the exit code. */
function recount({ folder, minHours, json }: Call): number {
  const runDir = checked(folder);
  // Each file again: it can be a link that leads out of the folder.
  const logPath = checked(join(runDir, "night.jsonl"));
  if (!existsSync(logPath)) throw new Error(`No run log at ${logPath}`);
  const reportPath = checked(join(runDir, "report.md"));
  const report = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : null;
  const result = recountRun(readRunLog(logPath), report, minHours, hostileIds());
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : renderRecount(result));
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
