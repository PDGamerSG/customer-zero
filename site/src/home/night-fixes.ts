// What the latest real night did about the kinds of email shown on the home page.
import { groupParked } from "../../../src/report.ts";
import { loadRun, loadRunList, type Fetcher } from "../night/load.ts";
import { parkedReason, type ItemView, type Story } from "../night/story.ts";
import { LINKS } from "./links.ts";

export type CrewFix = { after: string; prUrl: string };

export type CrewNight = { items: ItemView[]; merged: number; left: number; href: string };

const templateOf = (id: string): string => id.split(".")[0] ?? id;

/** The merged fix for the same kind of email, the same case before any other. */
export function fixFor(items: ItemView[], caseId: string): CrewFix | null {
  const kind = templateOf(caseId);
  const fixes = items.flatMap(({ templateId, outcome, isPrivate, after, prUrl }) =>
    outcome === "merged" && !isPrivate && after && prUrl && templateOf(templateId) === kind
      ? [{ templateId, after, prUrl }]
      : [],
  );
  const found = fixes.find(({ templateId }) => templateId === caseId) ?? fixes[0];
  return found ? { after: found.after, prUrl: found.prUrl } : null;
}

/** Parked items with the same customer and reason count as one thing. */
function leftForAPerson({ night }: Story): number {
  // The night's own items keep the reason of a private one, which is only counted here.
  const rows = night.items
    .filter(({ outcome }) => outcome === "parked")
    .map((item) => ({
      templateId: item.templateId,
      customerId: item.customerId,
      reason: parkedReason({ ...item, name: "", isPrivate: false }) ?? "",
    }));
  return groupParked(rows).length;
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
    left: leftForAPerson(loaded.story),
    href: `${LINKS.night}?run=${encodeURIComponent(run.id)}`,
  };
}
