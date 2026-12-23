// The list of published runs, and which of them the address asks for.
import { cleanText } from "../lib/clean-text.ts";

export type RunEntry = {
  id: string;
  label: string;
  path: string;
  supervisor?: string;
  trial?: boolean;
};

/** No colon means no scheme; no percent or backslash means no disguised dots or slashes. */
const PLAIN_PATH = /^[\w./-]+$/;

export function isSafePath(path: unknown): path is string {
  if (typeof path !== "string" || !PLAIN_PATH.test(path)) return false;
  return !path.startsWith("/") && !path.split("/").includes("..");
}

function toEntry(value: unknown): RunEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, label, path, supervisor, trial } = value as Record<string, unknown>;
  if (typeof id !== "string" || typeof label !== "string" || !isSafePath(path)) return null;
  const entry: RunEntry = { id, label: cleanText(label), path, trial: trial === true };
  return isSafePath(supervisor) ? { ...entry, supervisor } : entry;
}

/** Entries that are incomplete or point outside the site are left out. */
export function parseRunList(value: unknown): RunEntry[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => toEntry(entry)).filter((entry) => entry !== null);
}

/** The run named by ?run=, and without that the last in the list. */
export function pickRun(runs: RunEntry[], search: string): RunEntry | null {
  const wanted = new URLSearchParams(search).get("run");
  return runs.find(({ id }) => id === wanted) ?? runs.at(-1) ?? null;
}
