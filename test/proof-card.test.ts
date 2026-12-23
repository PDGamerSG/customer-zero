import assert from "node:assert/strict";
import { test } from "node:test";
import { renderProofCard, type ProofCardData } from "../src/crew/proof-card.ts";

const data: ProofCardData = {
  title: "fix: empty slot in welcome",
  caseId: "welcome",
  template: "templates/welcome.tsx",
  caller: "send.ts:12",
  customers: ["no-name", "missing-name"],
  langs: ["de", "en"],
  before: "Hi ,",
  after: "```` @team",
  reason: "Ask @maintainer:\n# <b>no</b> fallback.",
  file: "templates/welcome.tsx",
  line: 4,
  checks: [{ name: "Proving test", result: "a | b" }],
  gate: "waiting",
  commitSha: "abc",
  sessions: ["s1", "s2"],
  costUsd: 1.5,
};

test("renders the card exactly", () => {
  assert.equal(
    renderProofCard(data),
    `# fix: empty slot in welcome

- Case: welcome
- Template: templates/welcome.tsx
- Caller: send.ts:12
- Customers: no-name, missing-name
- Languages: de, en

## Before

\`\`\`
Hi ,
\`\`\`

## After

\`\`\`\`\`
\`\`\`\` @team
\`\`\`\`\`

## Why this is a defect

Ask @\u200bmaintainer: # &lt;b>no&lt;/b> fallback.

Where the value is lost: templates/welcome.tsx:4

## Checks

| Check | Result |
| --- | --- |
| Proving test | a \\| b |

## Quality gate

waiting at commit abc

## Record

- Agent sessions: s1, s2
- Cost: $1.5000
`,
  );
});

test("a passed gate claims no new issues, and says when cost and sessions are unknown", () => {
  const card = renderProofCard({ ...data, costUsd: null, sessions: [], gate: "passed" });
  assert.match(card, /\npassed, no new issues on this pull request, at commit abc\n/);
  assert.match(card, /Agent sessions: none recorded\n- Cost: unknown\n$/);
});
