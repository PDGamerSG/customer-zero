// Publishes a run: checks its files for things that must not go public, then copies them.
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseLog } from "../src/lib/night-parse.ts";

export type Files = {
  /** Null when there is no such file. */
  read(path: string): string | null;
  /** Makes the folder of the file when it is missing. */
  write(path: string, text: string): void;
};

export type Result = { code: 0 | 1; message: string };

const USAGE = 'Usage: npm run publish-run -- <run folder> "<label>" [--trial]';

const HOME_PATH = /\/Users\/[^/\s"'\\]|\/home\/[^/\s"'\\]+\//;

const TOKENS = [
  /\bgh[pousr]_[A-Za-z0-9]{20}/,
  /\bgithub_pat_\w{20}/,
  /\bsk-[\w-]{20}/,
  /\bsq[pua]_[0-9a-f]{40}/,
  /\bnpm_[A-Za-z0-9]{36}/,
  /\bAKIA[0-9A-Z]{16}/,
  /\bAIza[\w-]{35}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10}/,
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10}/,
  /\bBearer [\w.~+/-]{20}/,
];

const HOSTILE = /"customerId"\s*:\s*"hostile/;

function isOutsideAddress(word: string): boolean {
  const parts = word.split("@");
  if (parts.length !== 2 || parts[0] === "") return false;
  const labels = (parts[1] as string).toLowerCase().split(".").filter(Boolean);
  if (labels.length < 2 || !/^[a-z]{2}/.test(labels.at(-1) as string)) return false;
  return labels.slice(-2).join(".") !== "example.com";
}

const CHECKS: [string, (line: string) => boolean][] = [
  ["a home folder path", (line) => HOME_PATH.test(line)],
  [
    "an email address outside example.com",
    (line) => line.split(/[^\w.+@-]+/).some((word) => isOutsideAddress(word)),
  ],
  ["something that looks like a token", (line) => TOKENS.some((token) => token.test(line))],
  ["an event of a hostile customer", (line) => HOSTILE.test(line)],
];

/** What keeps a file from being published, with the first line of each kind. Never the text. */
export function findProblems(name: string, text: string): string[] {
  const lines = text.split("\n");
  return CHECKS.flatMap(([what, found]) => {
    const index = lines.findIndex((line) => found(line));
    return index === -1 ? [] : [`${name}, line ${index + 1}: ${what}`];
  });
}

/** The run's id, which names its folder on the site. Null when the text is not a run log. */
function runIdOf(text: string): string | null {
  try {
    const id = parseLog(text).stamps[0]?.runId ?? "";
    return /^\w[\w.-]*$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The list with the run's entry added, or put where its older entry was. Null when unreadable. */
function withEntry(list: string | null, entry: { id: string }): unknown[] | null {
  let runs: unknown;
  try {
    runs = JSON.parse(list ?? "[]");
  } catch {
    return null;
  }
  if (!Array.isArray(runs)) return null;
  const at = runs.findIndex((run) => (run as { id?: unknown } | null)?.id === entry.id);
  return at === -1 ? [...runs, entry] : runs.with(at, entry);
}

type Run = { dir: string; label: string; trial: boolean };

const refuse = (message: string): Result => ({ code: 1, message });

export function publishRun({ dir, label, trial }: Run, dataDir: string, files: Files): Result {
  const night = files.read(join(dir, "night.jsonl"));
  if (night === null) return refuse(`Not published. There is no night.jsonl in ${dir}.`);
  const id = runIdOf(night);
  if (id === null) return refuse("Not published. night.jsonl is not a run log with a usable run id.");
  const supervisor = files.read(join(dir, "supervisor.jsonl"));
  const copies: [string, string][] = [["night.jsonl", night]];
  if (supervisor !== null) copies.push(["supervisor.jsonl", supervisor]);

  const checked: [string, string][] = [...copies, ["The label", label]];
  const problems = checked.flatMap(([name, text]) => findProblems(name, text));
  if (problems.length > 0) return refuse(["Not published.", ...problems].join("\n"));

  const entry = {
    id,
    label,
    path: `data/${id}/night.jsonl`,
    ...(supervisor !== null && { supervisor: `data/${id}/supervisor.jsonl` }),
    ...(trial && { trial }),
  };
  const listPath = join(dataDir, "runs.json");
  const runs = withEntry(files.read(listPath), entry);
  if (runs === null) return refuse("Not published. runs.json is not a list. Repair it first.");
  for (const [name, text] of copies) files.write(join(dataDir, id, name), text);
  files.write(listPath, `${JSON.stringify(runs, null, 2)}\n`);
  return { code: 0, message: `Published run ${id}.` };
}

/** `resolveDir` turns the folder as typed into a full path. */
export function publishCommand(
  argv: string[],
  resolveDir: (folder: string) => string,
  dataDir: string,
  files: Files,
): Result {
  let parsed;
  try {
    const options = { trial: { type: "boolean" as const } };
    parsed = parseArgs({ args: argv, options, allowPositionals: true });
  } catch {
    return refuse(USAGE);
  }
  const [folder, label, ...others] = parsed.positionals;
  if (!folder || !label || others.length > 0) return refuse(USAGE);
  const run = { dir: resolveDir(folder), label, trial: parsed.values.trial === true };
  return publishRun(run, dataDir, files);
}
