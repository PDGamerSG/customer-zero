import type { CaseRender, CrewDeps } from "../../src/crew/types.ts";

export const FIXED_FILE = "packages/email/templates/welcome.tsx";

/** What the fake target renders; the fake agent changes it as a fix would. */
export type World = { broken: boolean };

export type RenderInput = Parameters<CrewDeps["render"]>[0];

export function renderOne(world: World, caseId: string, customerId: string, lang: string): CaseRender {
  const hole = world.broken && customerId !== "ordinary";
  const name = customerId === "ordinary" ? " Maria" : " there";
  const greeting = hole ? "Hi ," : `Hi${name},`;
  return {
    caseId,
    customerId,
    lang,
    text: `${greeting}\n\nWelcome.`,
    html: `<body><p>${greeting}</p><p>Welcome.</p></body>`,
    findings: hole ? [{ rule: "empty-slot", field: "name", evidence: "Hi ," }] : [],
  };
}

export function renderAll(world: World, input: RenderInput): CaseRender[] {
  const cases = input.caseId === null ? ["welcome", "invite"] : [input.caseId];
  return cases.flatMap((caseId) =>
    input.customers.flatMap((customer) =>
      input.langs.map((lang) => renderOne(world, caseId, customer, lang)),
    ),
  );
}
