// What the latest real night did about the kinds of email shown on the home page.
import { loadRun, loadRunList, type Fetcher } from "../night/load.ts";
import type { ItemView } from "../night/story.ts";
import { LINKS } from "./links.ts";

export type CrewFix = { before: string; after: string; prUrl: string };

export type CrewNight = { items: ItemView[]; merged: number; left: number; href: string };

const templateOf = (id: string): string => id.split(".")[0] ?? id;

/** The merged fix for the same kind of email, the same case before any other. */
export function fixFor(items: ItemView[], caseId: string): CrewFix | null {
  const kind = templateOf(caseId);
  const fixes = items.flatMap(({ templateId, outcome, isPrivate, before, after, prUrl }) =>
    outcome === "merged" && !isPrivate && before && after && prUrl && templateOf(templateId) === kind
      ? [{ templateId, before, after, prUrl }]
      : [],
  );
  const found = fixes.find(({ templateId }) => templateId === caseId) ?? fixes[0];
  return found ? { before: found.before, after: found.after, prUrl: found.prUrl } : null;
}

/** True when the crew's last try for this kind of email was refused and now waits for a person. */
export function refusedFix(items: ItemView[], caseId: string): boolean {
  const kind = templateOf(caseId);
  return items.some(
    ({ templateId, outcome, isPrivate, events }) =>
      outcome === "parked" &&
      !isPrivate &&
      templateOf(templateId) === kind &&
      events.findLast((event) => event.kind === "fix-result")?.label === "Fix failed",
  );
}

/** Null when no run that is not a trial can be read. */
export async function loadCrewNight(fetcher: Fetcher): Promise<CrewNight | null> {
  const run = (await loadRunList(fetcher)).findLast(({ trial }) => !trial);
  if (!run) return null;
  const loaded = await loadRun(fetcher, run);
  if (!("story" in loaded)) return null;
  return {
    items: loaded.story.items,
    merged: loaded.story.night.totals.fixesMerged,
    left: loaded.story.needs.length,
    href: `${LINKS.night}?run=${encodeURIComponent(run.id)}`,
  };
}
