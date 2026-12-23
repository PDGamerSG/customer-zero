import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { ECHO_RULES } from "../echo/check.ts";
import type { WorkItem } from "../target.ts";
import { leadCustomer } from "./item.ts";
import type { CrewDeps } from "./types.ts";

const SLOT = /\{\{(\w+)\}\}/g;

/** Fills the template in one pass, so a value that holds `{{x}}` stays as it is. */
export function fillPrompt(name: string, slots: Record<string, string>): string {
  const template = readFileSync(new URL(`./prompts/${name}.txt`, import.meta.url), "utf8");
  const used = new Set<string>();
  const text = template.replace(SLOT, (_match, slot: string) => {
    const value = Object.hasOwn(slots, slot) ? slots[slot] : undefined;
    if (value === undefined) throw new Error(`Prompt ${name}: no value for {{${slot}}}`);
    used.add(slot);
    return value;
  });
  const unused = Object.keys(slots).filter((slot) => !used.has(slot));
  if (unused.length > 0) throw new Error(`Prompt ${name}: unused slot ${unused.join(", ")}`);
  return text;
}

export function writePrompt(stateDir: string, itemId: string, name: string, text: string): string {
  const path = resolve(join(stateDir, "prompts", itemId, `${name}.txt`));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** Outside text must not be able to close the data block it stands in. */
export function asData(text: string): string {
  return text.replaceAll("BEGIN DATA", "BEGIN_DATA").replaceAll("END DATA", "END_DATA");
}

/** The slots every prompt has. */
export function commonSlots({ target }: CrewDeps): Record<string, string> {
  const { nodeBinary, builderNotes } = target;
  const node = isAbsolute(nodeBinary) ? nodeBinary : process.execPath;
  return {
    notes: builderNotes.map((note) => `- ${note}`).join("\n") || "- none",
    nodeFolder: dirname(node),
  };
}

function ruleMeaning(rule: string): string {
  return ECHO_RULES.find(({ id }) => id === rule)?.description ?? "The template failed to render.";
}

/** The slots that describe the finding. */
export function findingSlots(deps: CrewDeps, item: WorkItem): Record<string, string> {
  const customer = deps.customers.find(({ id }) => id === leadCustomer(item));
  return {
    case: item.caseId,
    rule: item.rule,
    ruleMeaning: ruleMeaning(item.rule),
    field: item.field ?? "none",
    customerName: asData(JSON.stringify(customer?.name ?? null)),
    caller: item.caller,
    template: item.template,
    languages: item.langs.join(", "),
    before: asData(item.before),
  };
}
