// Run by hand: npm run data -- <render-lines.jsonl>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCustomers } from "../../src/customers.ts";
import { parseRenderLines, toRenderCheck } from "./render-check.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const [input] = process.argv.slice(2);
if (input === undefined) {
  process.stderr.write("Usage: npm run data -- <render-lines.jsonl>\n");
  process.exit(2);
}

const lines = parseRenderLines(readFileSync(resolve(input), "utf8"));
const customers = loadCustomers(here("../../customers/customers.json"));
const { check, leftOut } = toRenderCheck(lines, customers);
const out = here("../public/data/render-check.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(check)}\n`);
process.stdout.write(
  `Wrote ${check.totals.emails} emails to ${out}. Left out ${leftOut} hostile lines.\n`,
);
