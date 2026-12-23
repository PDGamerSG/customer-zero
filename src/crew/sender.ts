import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Ledger } from "../ledger.ts";
import type { RunLog } from "../runlog.ts";
import type { RenderOptions, RenderResult, TargetLine } from "../target.ts";
import { renderFailure } from "../tools/render-failure.ts";
import { openPairs, pairKeyOf, type OpenPairs, type Tonight } from "./postmaster.ts";

/** `renderTarget` bound to the main clone and the customer file. */
export type RenderPass = (outFile: string, options: RenderOptions) => Promise<RenderResult>;

export type SenderDeps = { stateDir: string; ledger: Ledger; log: RunLog; render: RenderPass };

export type Sent = OpenPairs & { lines: TargetLine[] };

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
  throw await renderFailure(stateDir, stderr, lines.length);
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
