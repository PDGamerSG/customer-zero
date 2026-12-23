import { appendFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Ledger } from "../ledger.ts";
import type { RunLog } from "../runlog.ts";
import type { RenderOptions, RenderResult, TargetLine } from "../target.ts";
import { openPairs, pairKeyOf, type OpenPairs, type Tonight } from "./postmaster.ts";

/** `renderTarget` bound to the main clone and the customer file. */
export type RenderPass = (outFile: string, options: RenderOptions) => Promise<RenderResult>;

export type SenderDeps = { stateDir: string; ledger: Ledger; log: RunLog; render: RenderPass };

export type Sent = OpenPairs & { lines: TargetLine[] };

/** The adapter's own words can hold hostile values, so they stay in the private folder. */
async function keepPrivately(stateDir: string, stderr: string): Promise<void> {
  const folder = join(stateDir, "private");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await appendFile(join(folder, "render-errors.log"), `${stderr}\n`, { mode: 0o600 });
}

/** Renders into `<stateDir>/renders/<name>`; throws when the adapter failed as a whole. */
export async function renderLines(
  { stateDir, render }: Pick<SenderDeps, "stateDir" | "render">,
  name: string,
  options: RenderOptions,
): Promise<TargetLine[]> {
  const folder = resolve(join(stateDir, "renders"));
  await mkdir(folder, { recursive: true });
  const { ok, lines, stderr } = await render(join(folder, name), options);
  if (ok) return lines;
  await keepPrivately(stateDir, stderr);
  const how = stderr.includes("Adapter timed out after") ? "timed out" : "failed";
  throw new Error(
    `Rendering ${how}: the adapter wrote ${lines.length} lines; see private/render-errors.log`,
  );
}

export async function sendPass(deps: SenderDeps, tonight: Tonight): Promise<Sent> {
  const lines = await renderLines(deps, "pass.jsonl", tonight);
  const pairs = openPairs(lines, deps.ledger);
  const open = new Map(pairs.open.map((line) => [pairKeyOf(line), line]));
  for (const { caseId, customerId } of open.values()) {
    deps.log.event("pair-rendered", { templateId: caseId, customerId });
  }
  return { lines, ...pairs };
}
