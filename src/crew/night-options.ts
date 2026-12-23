import { existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { pathInside } from "../safe-path.ts";
import type { CrewLimits } from "./types.ts";

export const HELP = `node src/night.ts --target <file> [options]

  --target <file>      target config, for example targets/documenso.json (required)
  --hours <n>          how long to work, decimals allowed (default 6)
  --state <dir>        the crew's own files (default .state)
  --runs <dir>         run logs and reports (default runs)
  --max-items <n>      work items per pass (default 6)
  --pass-minutes <n>   time from the start of one pass to the next (default 15)
  --customers <file>   customer list (default customers/customers.json)
  --cases <a,b>        only these cases
  --once               one pass, restarts included, then the report, then exit
  --dry-run            render, inspect and judge only
  --help               show this text

Paths must be inside the working folder, the folder that contains the project or the temporary folder.`;

export class UsageError extends Error {
  override name = "UsageError";
}

export type NightOptions = {
  target: string;
  hours: number;
  stateDir: string;
  runsDir: string;
  maxItems: number;
  passMinutes: number;
  customersPath: string;
  cases?: string[];
  once: boolean;
  dryRun: boolean;
};

/** Dots only between other characters, so `..` is not an id. */
const CASE_ID = /^[a-z0-9][\w-]*(?:\.[\w-]+)*$/i;

function readArgs(argv: string[]) {
  const text = { type: "string" } as const;
  const flag = { type: "boolean", default: false } as const;
  try {
    return parseArgs({
      args: argv,
      options: {
        target: text,
        hours: { ...text, default: "6" },
        state: { ...text, default: ".state" },
        runs: { ...text, default: "runs" },
        "max-items": { ...text, default: "6" },
        "pass-minutes": { ...text, default: "15" },
        customers: { ...text, default: "customers/customers.json" },
        cases: text,
        once: flag,
        "dry-run": flag,
        help: flag,
      },
    }).values;
  } catch (cause) {
    throw new UsageError((cause as Error).message, { cause });
  }
}

function positive(value: string, name: string): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new UsageError(`${name} must be a positive number, not "${value}"`);
  }
  return number;
}

function whole(value: string, name: string): number {
  const number = positive(value, name);
  if (!Number.isInteger(number)) throw new UsageError(`${name} must be a whole number, not "${value}"`);
  return number;
}

/**
 * The real path of a command-line value, refused outside the allowed folders. Nothing may touch
 * the file system with the value itself, only with what this returns.
 */
function allowed(value: string, option: string): string {
  const parent = fileURLToPath(new URL("../../..", import.meta.url));
  try {
    return pathInside(value, [process.cwd(), parent, tmpdir()]);
  } catch (cause) {
    throw new UsageError(`${option}: ${(cause as Error).message}`, { cause });
  }
}

function file(value: string, option: string): string {
  const path = allowed(value, option);
  if (!existsSync(path) || !statSync(path).isFile()) throw new UsageError(`${option}: no file ${path}`);
  return path;
}

/** A folder that exists or can be made. */
function folder(value: string, option: string): string {
  const path = allowed(value, option);
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  if (!statSync(existing).isDirectory()) throw new UsageError(`${option}: ${existing} is not a folder`);
  return path;
}

function caseList(value: string): string[] {
  const cases = value.split(",");
  if (!cases.every((id) => CASE_ID.test(id))) {
    throw new UsageError(`--cases must be case ids separated by commas, not "${value}"`);
  }
  return cases;
}

export function parseNightOptions(argv: string[]): NightOptions | "help" {
  const values = readArgs(argv);
  if (values.help) return "help";
  if (!values.target) throw new UsageError("--target is required");
  return {
    target: file(values.target, "--target"),
    hours: positive(values.hours, "--hours"),
    stateDir: folder(values.state, "--state"),
    runsDir: folder(values.runs, "--runs"),
    maxItems: whole(values["max-items"], "--max-items"),
    passMinutes: positive(values["pass-minutes"], "--pass-minutes"),
    customersPath: file(values.customers, "--customers"),
    ...(values.cases !== undefined && { cases: caseList(values.cases) }),
    once: values.once,
    dryRun: values["dry-run"],
  };
}

export function readLimits(env: NodeJS.ProcessEnv): CrewLimits {
  const read = (name: string, fallback: number, check = positive) =>
    env[name] ? check(env[name], name) : fallback;
  return {
    judgeTimeoutSec: read("JUDGE_TIMEOUT", 420, whole),
    buildTimeoutSec: read("BUILD_TIMEOUT", 900, whole),
    maxRequests: read("AGENT_MAX_REQUESTS", 80, whole),
    itemCostCapUsd: read("ITEM_COST_CAP", 5),
  };
}
