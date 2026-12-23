// node src/report-cli.ts <run folder>: writes the morning report email into that folder.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCustomers } from "./customers.ts";
import { LOG_FILE, writeReportEmail } from "./report-files.ts";

const USAGE_EXIT = 2;
const CUSTOMERS = fileURLToPath(new URL("../customers/customers.json", import.meta.url));

function main(args: string[]): number {
  const [runDir, ...others] = args;
  if (!runDir || others.length > 0) {
    process.stderr.write("Usage: node src/report-cli.ts <run folder>\n");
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
