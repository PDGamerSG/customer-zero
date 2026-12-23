import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after } from "node:test";
import type { CaseRender, CrewDeps } from "../../src/crew/types.ts";
import type { Customer } from "../../src/customers.ts";
import { openLedger } from "../../src/ledger.ts";
import { createRunLog, readRunLog } from "../../src/runlog.ts";
import type { WorkItem } from "../../src/target.ts";
import type { AgentRequest, AgentResult } from "../../src/tools/agent.ts";
import { createFakeGit } from "./fake-git.ts";
import { createFakeGitHub } from "./fake-github.ts";
import { createFakeSonar } from "./fake-sonar.ts";

export const TEST_FILE = "packages/email/tests/customer-zero-welcome-abcdef12.test.ts";
export const FIXED_FILE = "packages/email/templates/welcome.tsx";

export const item: WorkItem = {
  id: "abcdef1234567890",
  target: "app",
  caseId: "welcome",
  template: "packages/email/templates/welcome.tsx",
  caller: "packages/lib/send.ts:12",
  rule: "empty-slot",
  field: "name",
  before: "Hi ,",
  customers: ["no-name", "missing-name"],
  langs: ["de", "en"],
  where: ["text"],
  occurrences: [
    { customerId: "missing-name", lang: "de" },
    { customerId: "missing-name", lang: "en" },
    { customerId: "no-name", lang: "en" },
  ],
  templateHashes: { "no-name": "hash-empty", "missing-name": "hash-null" },
};

const customers: Customer[] = [
  { id: "no-name", kind: "awkward", name: "", note: "empty" },
  { id: "missing-name", kind: "awkward", name: null, note: "null" },
  { id: "ordinary", kind: "awkward", name: "Maria", note: "control" },
];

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

export type Step = "judge" | "prove" | "fix" | "repair";
type Script = (request: AgentRequest) => Partial<AgentResult> | void;

export type FakeCrew = ReturnType<typeof createFakeCrew>;

const root = mkdtempSync(join(tmpdir(), "crew-"));
after(() => rmSync(root, { recursive: true, force: true }));

export function createFakeCrew() {
  const dir = mkdtempSync(join(root, "case-"));
  const world: World = { broken: true };
  const git = createFakeGit();
  const github = createFakeGitHub((branch) => git.remote.get(branch) ?? null);
  const sonar = createFakeSonar();
  const head = () => git.remote.get(`customer-zero/${item.id}`) ?? null;
  sonar.gates = [{ status: "OK", analysedSha: head }];
  const requests: AgentRequest[] = [];
  const commands: string[] = [];
  let time = Date.UTC(2026, 11, 23);

  const verdict = (value: unknown, cwd: string) => {
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "customer-zero-verdict.json"), JSON.stringify(value));
  };
  const ruling = { verdict: "real-defect", file: FIXED_FILE, line: 4, reason: "No fallback." };
  const scripts: Record<Step, Script> = {
    judge: ({ cwd }) => verdict(ruling, cwd),
    prove: ({ cwd }) => git.edit(cwd, TEST_FILE),
    fix: ({ cwd }) => {
      git.edit(cwd, FIXED_FILE);
      world.broken = false;
    },
    repair: ({ cwd }) => {
      git.edit(cwd, FIXED_FILE);
      world.broken = false;
    },
  };
  const log = createRunLog(join(dir, "log"), "run");
  const ledger = openLedger(join(dir, "ledger.sqlite"));
  after(() => ledger.close());

  const deps: CrewDeps = {
    target: {
      name: "app",
      forkRepo: "owner/name",
      baseBranch: "main",
      slotsDir: join(dir, "slots"),
      slots: 4,
      nodeBinary: "/opt/node/bin/node",
      testDir: "packages/email/tests",
      testFileCommand: "cd packages/email && npx vitest run tests/{file}",
      testCommand: "npm test",
      langs: ["en", "de"],
      builderNotes: ["Templates use React Email."],
      protectedPaths: ["packages/lib/"],
      gate: { required: true, pollMs: 1000, timeoutMs: 3000 },
      checks: { pollMs: 1000, timeoutMs: 3000 },
    },
    limits: { judgeTimeoutSec: 60, buildTimeoutSec: 120, maxRequests: 9, itemCostCapUsd: 5 },
    customers,
    stateDir: join(dir, "state"),
    agent: {
      async run(request) {
        requests.push(request);
        const step = basename(request.promptFile).split("-")[0] as Step;
        const extra = scripts[step](request);
        return {
          exitCode: 0,
          timedOut: false,
          resultFile: null,
          sessionId: `s${requests.length}`,
          costUsd: 0.5,
          classification: null,
          quotaExceeded: false,
          finalText: "",
          ...extra,
        };
      },
    },
    git,
    github,
    sonar,
    async render(input) {
      return renderAll(world, input);
    },
    async runTargetCommand(_dir, command) {
      commands.push(command);
      const failing = command.includes("vitest") && world.broken;
      return failing ? { code: 1, output: "customer-zero: greeting has a name" } : { code: 0, output: "ok" };
    },
    log,
    ledger,
    async sleep(ms) {
      time += ms;
    },
    now: () => new Date(time),
  };

  return {
    deps,
    world,
    git,
    github,
    sonar,
    scripts,
    requests,
    commands,
    verdict,
    head,
    events: () => readRunLog(log.path).events,
    eventsOf: (kind: string) =>
      readRunLog(log.path)
        .events.filter((event) => event.kind === kind)
        .map((event) => event.data as Record<string, unknown>),
    prompt: (index: number) => readFileSync(requests[index]?.promptFile ?? "", "utf8"),
  };
}
