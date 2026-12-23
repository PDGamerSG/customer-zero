import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { InMemoryOmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import { createQueue } from "../../src/crew/queue.ts";
import type { Night } from "../../src/crew/pass.ts";
import type { Customer } from "../../src/customers.ts";
import { markerFor } from "../../src/echo/window.ts";
import type { RenderOptions, RenderResult, TargetConfig, TargetLine } from "../../src/target.ts";
import { createFakeCrew, FIXED_FILE, type FakeCrew } from "./fake-crew.ts";

export const HOSTILE: Customer = {
  id: "hostile-link",
  kind: "hostile",
  name: "Zed https://secret-evil.example/x",
  note: "An address.",
};

export const LANGS = ["en", "de"];
export const config = { name: "app", langs: LANGS } as TargetConfig;

export type FullRender = {
  cases: string[];
  /** Extra text a case shows, for a second defect. */
  extra: Record<string, string>;
  /** Fields the app's own input rule refuses, by customer. */
  blocked: string[];
  calls: { outFile: string; options: RenderOptions }[];
  /** Set to make the adapter fail as a whole. */
  failure: string | null;
};

function lineOf(
  crew: FakeCrew,
  full: FullRender,
  [caseId, customer, lang]: [string, Customer, string],
): TargetLine {
  const { name } = customer;
  // "invite" stays as it is: its caller guards it.
  const hole = !name && (caseId === "invite" || crew.world.broken);
  const shown = name || (hole ? "" : "there");
  const extra = customer.id === "ordinary" ? "" : (full.extra[caseId] ?? "");
  const body = (value: string) => ({
    text: `Hi ${value},\n\nWelcome.${extra}`,
    html: `<body><p>Hi ${value},</p><p>Welcome.${extra}</p></body>`,
  });
  return {
    target: "app",
    caseId,
    template: `packages/email/templates/${caseId}.tsx`,
    caller: "packages/lib/send.ts:12",
    customerId: customer.id,
    lang,
    templateHash: `${caseId}-${customer.id}`,
    customerKind: customer.kind,
    blockedAtInput: { name: full.blocked.includes(customer.id) },
    values: { name },
    output: body(shown),
    markerOutput: body(markerFor("name")),
    sampleDefaults: [],
  };
}

export function createFullRender(crew: FakeCrew) {
  const full: FullRender = { cases: ["invite", "welcome"], extra: {}, blocked: [], calls: [], failure: null };
  async function renderPass(outFile: string, options: RenderOptions): Promise<RenderResult> {
    full.calls.push({ outFile, options });
    if (full.failure !== null) return { ok: false, lines: [], stderr: full.failure };
    const customers = crew.deps.customers.filter(({ id }) => options.customers?.includes(id) ?? true);
    const lines = (options.cases ?? full.cases).flatMap((caseId) =>
      customers.flatMap((customer) => LANGS.map((lang) => lineOf(crew, full, [caseId, customer, lang]))),
    );
    return { ok: true, lines, stderr: "" };
  }
  return { full, renderPass };
}

/** A fake crew whose agent can work on any item, and whose gate follows each pull request. */
export function createNightCrew() {
  const crew = createFakeCrew();
  crew.deps.customers = [...crew.deps.customers, HOSTILE];
  crew.sonar.gates = [
    {
      status: "OK",
      analysedSha: (number) => crew.git.remote.get(crew.github.pullRequests[number - 1]?.branch ?? "") ?? null,
    },
  ];
  const prompts: string[] = [];
  const base = crew.deps.agent;
  crew.deps.agent = {
    async run(request) {
      prompts.push(readFileSync(request.promptFile, "utf8"));
      if (basename(request.cwd) !== "reporter") return base.run(request);
      writeFileSync(join(request.cwd, "summary.txt"), "All quiet.\nNothing is on fire.\n");
      const result = { exitCode: 0, timedOut: false, resultFile: null, sessionId: null, costUsd: null };
      return { ...result, classification: null, quotaExceeded: false, finalText: "" };
    },
  };
  crew.scripts.judge = ({ cwd, promptFile }) => {
    const guarded = readFileSync(promptFile, "utf8").includes("templates/invite.tsx");
    const verdict = guarded ? "guarded-by-caller" : "real-defect";
    crew.verdict({ verdict, file: FIXED_FILE, line: 4, reason: "Because." }, cwd);
  };
  crew.scripts.prove = ({ cwd, promptFile }) => {
    const [, testFile = ""] = /new file, `([^`]+)`/.exec(readFileSync(promptFile, "utf8")) ?? [];
    crew.git.edit(cwd, testFile);
  };
  return { crew, prompts, ...createFullRender(crew) };
}

export type NightCrew = ReturnType<typeof createNightCrew>;

export function createFakeNight(changes: Partial<Night> = {}) {
  const made = createNightCrew();
  const { deps } = made.crew;
  const night: Night = {
    deps,
    journal: new InMemoryOmegaDurableTaskJournalStore(),
    queue: createQueue(join(deps.stateDir, "queue.json")),
    config,
    catalogue: null,
    renderPass: made.renderPass,
    maxItems: 6,
    dryRun: false,
    deadline: deps.now().getTime() + 3_600_000,
    stopped: () => false,
    ...changes,
  };
  return { ...made, night };
}
