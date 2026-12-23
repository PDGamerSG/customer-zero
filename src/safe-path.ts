import { resolve, sep } from "node:path";

/** The resolved path, if it is one of the roots or lies inside one; otherwise throws. */
export function pathInside(path: string, roots: string[]): string {
  const resolved = resolve(path);
  const inside = roots.some((root) => {
    const base = resolve(root);
    // The separator keeps "/a/bc" out of "/a/b".
    const prefix = base.endsWith(sep) ? base : `${base}${sep}`;
    return resolved === base || resolved.startsWith(prefix);
  });
  if (!inside) throw new Error(`${resolved} is outside the allowed folders`);
  return resolved;
}
