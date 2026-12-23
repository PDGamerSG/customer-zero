// The made-up work item and its app. Importing this starts nothing, so a plain command can use it.
import type { CrewLimits, CrewTarget } from "../../src/crew/types.ts";
import type { Customer } from "../../src/customers.ts";
import type { WorkItem } from "../../src/target.ts";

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

export const customers: Customer[] = [
  { id: "no-name", kind: "awkward", name: "", note: "empty" },
  { id: "missing-name", kind: "awkward", name: null, note: "null" },
  { id: "ordinary", kind: "awkward", name: "Maria", note: "control" },
];

export const limits: CrewLimits = { judgeTimeoutSec: 60, buildTimeoutSec: 120, maxRequests: 9, itemCostCapUsd: 5 };

export function createTarget(slotsDir: string): CrewTarget {
  return {
    name: "app",
    forkRepo: "owner/name",
    baseBranch: "main",
    branchPrefix: "customer-zero/",
    slotsDir,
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
  };
}
