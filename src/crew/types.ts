import type { HandoffRequest } from "@future-agi/omega-core";
import type { Customer } from "../customers.ts";
import type { Ledger } from "../ledger.ts";
import type { RunLog } from "../runlog.ts";
import type { Git } from "../tools/git.ts";
import type { GitHub } from "../tools/github.ts";
import type { Sonar } from "../tools/sonar.ts";
import type { RunAs } from "./omega-agents.ts";

export type CaseRender = {
  caseId: string;
  customerId: string;
  lang: string;
  html: string;
  text: string;
  findings: { rule: string; field: string | null; evidence: string }[];
};

/** Renders the emails of the checkout in `dir`. `caseId: null` means every case. Rejects when rendering could not run. */
export type RenderCases = (input: {
  dir: string;
  caseId: string | null;
  customers: string[];
  langs: string[];
}) => Promise<CaseRender[]>;

export type CrewTarget = {
  name: string;
  forkRepo: string;
  baseBranch: string;
  /** Put before the item's id to name its branch. */
  branchPrefix: string;
  /** Worktree folders. */
  slotsDir: string;
  /** Pool size, at most 4. */
  slots: number;
  /** Node of the target; its folder goes first on PATH for target commands. */
  nodeBinary: string;
  testDir: string;
  testFileCommand: string;
  /** The target's own tests, run from the checkout's root. */
  testCommand: string;
  langs: string[];
  /** Facts about the target for the prompts. */
  builderNotes: string[];
  /** Path prefixes a fix may never change. */
  protectedPaths: string[];
  gate: { required: boolean; pollMs: number; timeoutMs: number };
  checks: { pollMs: number; timeoutMs: number };
};

export type CrewLimits = {
  judgeTimeoutSec: number;
  buildTimeoutSec: number;
  maxRequests: number;
  itemCostCapUsd: number;
};

export type CrewDeps = {
  target: CrewTarget;
  limits: CrewLimits;
  customers: Customer[];
  stateDir: string;
  runAs: RunAs;
  git: Git;
  github: GitHub;
  sonar: Sonar;
  render: RenderCases;
  runTargetCommand: (dir: string, command: string) => Promise<{ code: number | null; output: string }>;
  log: RunLog;
  ledger: Ledger;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
};

export type Stop = { status: "clean" | "parked"; reason: string };

/** What a step cost. */
export type Spend = {
  /** Sum of the known agent costs, null when none is known. */
  costUsd: number | null;
  sessions: string[];
};

/** Every step result is plain JSON: it goes into a journal. */
export type StepResult = Spend & { stop: Stop | null };

export const VERDICTS = ["real-defect", "guarded-by-caller", "deliberate", "needs-person"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type Ruling = { verdict: Verdict; file: string; line: number; reason: string };

/** `handoff` is whom the Judge passed the item to, kept in the journal for the next step. */
export type JudgeResult = StepResult & Ruling & { baseSha: string; handoff: HandoffRequest | null };

/** When parked there is no test commit, and `testSha` is the base sha. */
export type ProveResult = StepResult & { testFile: string; testSha: string };

export type FixResult = StepResult & { fixSha: string };

export type RepairResult = StepResult & { headSha: string };

export type CheckLine = { name: string; result: string };

export type Verification =
  | { ok: true; before: string; after: string; checks: CheckLine[] }
  | { ok: false; problem: string };

export type VerifyResult = StepResult & {
  ok: boolean;
  headSha: string;
  before: string;
  after: string;
  checks: CheckLine[];
  /** The last problem when it never passed. */
  problem: string | null;
  /** How many times the Builder was asked to repair. */
  repairs: number;
};

export type PublishResult = StepResult & { prNumber: number; prUrl: string; headSha: string };

export type GateResult = StepResult & { headSha: string; gate: string };

export type MergeResult = StepResult & { prUrl: string; mergeSha: string };

/** What the steps before publishing returned. */
export type BuiltItem = {
  judge: JudgeResult;
  prove: ProveResult;
  fix: FixResult;
  verify: VerifyResult;
};
export type PublishedItem = BuiltItem & { publish: PublishResult };
export type GatedItem = PublishedItem & { gate: GateResult };
