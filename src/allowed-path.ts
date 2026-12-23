import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

/** Follows links on the nearest existing entry; throws on a dangling link. */
function realCandidate(path: string): string {
  let existing = path;
  const missing: string[] = [];
  while (!lstatSync(existing, { throwIfNoEntry: false })) {
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  return join(realpathSync(existing), ...missing);
}

/** A root that does not exist allows nothing. */
function realRoot(root: string): string[] {
  try {
    return [realpathSync(root)];
  } catch {
    return [];
  }
}

/** The real path of `input`, if it is one of the roots or inside one. Throws otherwise. */
export function allowedPath(input: string, roots: readonly string[]): string {
  const path = resolve(input);
  const refusal = `Path ${path} is not inside an allowed folder: ${roots.join(", ")}`;
  let candidate: string;
  try {
    candidate = realCandidate(path);
  } catch (cause) {
    throw new Error(refusal, { cause });
  }
  for (const root of roots.flatMap((entry) => realRoot(entry))) {
    // "/" already ends with the separator.
    const base = root.endsWith(sep) ? root.slice(0, -sep.length) : root;
    if (candidate === root || candidate.startsWith(base + sep)) return candidate;
  }
  throw new Error(refusal);
}
