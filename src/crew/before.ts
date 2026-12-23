import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkItem } from "../target.ts";
import { itemDir } from "./item.ts";
import type { CaseRender, CrewDeps } from "./types.ts";

export const CONTROL_ID = "ordinary";

/** The item's case for its customers, and every case for the control customer. */
export type Renders = { item: CaseRender[]; control: CaseRender[] };

export function renderItem(deps: CrewDeps, item: WorkItem, dir: string): Promise<CaseRender[]> {
  const { customers, caseId } = item;
  return deps.render({ dir, caseId, customers, langs: deps.target.langs });
}

export function renderControl(deps: CrewDeps, dir: string): Promise<CaseRender[]> {
  return deps.render({ dir, caseId: null, customers: [CONTROL_ID], langs: deps.target.langs });
}

function beforePath(deps: CrewDeps, item: WorkItem): string {
  return join(itemDir(deps, item), "before.json");
}

export async function saveBefore(deps: CrewDeps, item: WorkItem, dir: string): Promise<void> {
  const renders: Renders = {
    item: await renderItem(deps, item, dir),
    control: await renderControl(deps, dir),
  };
  const path = beforePath(deps, item);
  mkdirSync(itemDir(deps, item), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(renders));
  renameSync(`${path}.tmp`, path);
}

export function readBefore(deps: CrewDeps, item: WorkItem): Renders {
  return JSON.parse(readFileSync(beforePath(deps, item), "utf8")) as Renders;
}
