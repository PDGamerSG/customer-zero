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

/** The path, or the root it equals, if it is one of the roots or lies inside one. */
function within(path: string, roots: readonly string[]): string | null {
  // A plain loop: SonarQube does not follow a check inside a callback (S8707).
  for (const root of roots) {
    // The separator keeps "/a/bc" out of "/a/b"; "/" already ends with one.
    const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
    if (path === root) return root;
    if (path.startsWith(prefix)) return path;
  }
  return null;
}

/** The real path, if it is one of the roots or lies inside one; otherwise throws. */
export function pathInside(path: string, roots: readonly string[]): string {
  const resolved = resolve(path);
  const refusal = `${resolved} is outside the allowed folders: ${roots.join(", ")}`;
  const realRoots: string[] = [];
  const namedRoots: string[] = [];
  for (const root of roots) {
    const real = realRoot(root);
    if (real === null) continue;
    realRoots.push(real);
    namedRoots.push(resolve(root), real);
  }
  // By name first: the input must not reach the file system unchecked.
  const named = within(resolved, namedRoots);
  if (named === null) throw new Error(refusal);
  let candidate: string;
  try {
    // Stops at an existing root at the latest, as missing roots were left out.
    candidate = realCandidate(named);
  } catch (cause) {
    throw new Error(refusal, { cause });
  }
  // Again, on where the links lead.
  const real = within(candidate, realRoots);
  if (real === null) throw new Error(refusal);
  return real;
}
