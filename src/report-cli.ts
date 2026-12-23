// node src/report-cli.ts <run folder>: writes the morning report email into that folder.
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadCustomers } from "./customers.ts";
import { LOG_FILE, writeReportEmail } from "./report-files.ts";
import { pathInside } from "./safe-path.ts";

const USAGE_EXIT = 2;
const PROJECT_DIR = dirname(import.meta.dirname);
const CUSTOMERS = join(PROJECT_DIR, "customers", "customers.json");

/** The real path, refused when it leads outside the folders a run may be read from. */
function checked(path: string): string {
  return pathInside(path, [process.cwd(), dirname(PROJECT_DIR), tmpdir()]);
}

/** The run folder, with each file in it checked too: one can be a link that leads out. */
function checkedRunDir(folder: string): string {
  const runDir = checked(folder);
  for (const name of [LOG_FILE, "report.html", "report.txt"]) checked(join(runDir, name));
  return runDir;
}

function main(args: string[]): number {
  const [folder, ...others] = args;
  if (!folder || others.length > 0) {
    process.stderr.write("Usage: node src/report-cli.ts <run folder>\n");
    return USAGE_EXIT;
  }
  let runDir: string;
  try {
    runDir = checkedRunDir(folder);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return USAGE_EXIT;
  }
  if (!existsSync(join(runDir, LOG_FILE))) {
    process.stderr.write(`No ${LOG_FILE} in ${runDir}\n`);
    return USAGE_EXIT;
  }
  const { html, text } = writeReportEmail(runDir, loadCustomers(CUSTOMERS));
  process.stdout.write(`${html}\n${text}\n`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
