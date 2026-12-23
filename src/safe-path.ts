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

/** Null for a root that does not exist: it allows nothing. */
function realRoot(root: string): string | null {
  try {
    return realpathSync(root);
  } catch {
    return null;
  }
}

/** The real path, if it is one of the roots or lies inside one; otherwise throws. */
export function pathInside(path: string, roots: readonly string[]): string {
  const resolved = resolve(path);
  const refusal = `${resolved} is outside the allowed folders: ${roots.join(", ")}`;
  let candidate: string;
  try {
    candidate = realCandidate(resolved);
  } catch (cause) {
    throw new Error(refusal, { cause });
  }
  // A plain loop: SonarQube does not follow a check inside a callback (S8707).
  for (const entry of roots) {
    const root = realRoot(entry);
    if (root === null) continue;
    // The separator keeps "/a/bc" out of "/a/b"; "/" already ends with one.
    const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
    if (candidate === root) return root;
    if (candidate.startsWith(prefix)) return candidate;
  }
  throw new Error(refusal);
}
