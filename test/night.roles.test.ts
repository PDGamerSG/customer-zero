import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { checkCatalogue, inspectPass } from "../src/crew/inspector.ts";
import { listTonight, openPairs } from "../src/crew/postmaster.ts";
import { createQueue } from "../src/crew/queue.ts";
import { createCrewAgents } from "../src/crew/omega-agents.ts";
import { buildReport, writeReport } from "../src/crew/reporter.ts";
import { sendPass } from "../src/crew/sender.ts";
import type { Agent } from "../src/tools/agent.ts";
import { item } from "./fakes/fake-crew.ts";
import { config, createNightCrew, LANGS } from "./fakes/fake-night.ts";

const root = mkdtempSync(join(tmpdir(), "roles-"));
after(() => rmSync(root, { recursive: true, force: true }));

async function send() {
  const made = createNightCrew();
  const { stateDir, ledger, log, customers } = made.crew.deps;
  const tonight = listTonight(customers, config, ["welcome"]);
  const deps = { stateDir, ledger, log, render: made.renderPass };
  return { ...made, deps, tonight, sent: await sendPass(deps, tonight) };
}

test("the Postmaster lists everyone and splits settled from open pairs", async () => {
  const { crew, tonight, sent } = await send();
  assert.deepEqual(tonight.cases, ["welcome"]);
  assert.equal(tonight.customers.length, 4);
  assert.equal(listTonight(crew.deps.customers, config).cases, undefined);
  assert.equal(sent.lines.length, 8);
  assert.equal(sent.open.length, 6);
  const row = { templateId: "welcome", customerId: "ordinary", templateHash: "welcome-ordinary" };
  const rest = { findingRule: null, prUrl: null, commitSha: null, reason: null };
  crew.deps.ledger.settle({ ...row, ...rest, status: "clean", decidedAt: "2026-12-23" });
  assert.equal(openPairs(sent.lines, crew.deps.ledger).settled.length, 2);
});

test("the Sender logs open pairs and keeps a failure's words private", async () => {
  const { crew, deps, full, tonight } = await send();
  assert.equal(crew.eventsOf("pair-rendered").length, 3);
  assert.match(full.calls[0]?.outFile ?? "", /renders\/pass\.jsonl$/);
  full.failure = "Adapter timed out after 5 ms: secret";
  await assert.rejects(sendPass(deps, tonight), (error: Error) => {
    assert.match(error.message, /Rendering timed out/);
    return !error.message.includes("secret");
  });
  assert.match(readFileSync(join(deps.stateDir, "private/render-errors.log"), "utf8"), /secret/);
});

test("the Inspector logs each finding once, settles clean pairs and groups the work", async () => {
  const { crew, sent } = await send();
  const items = inspectPass(crew.deps, sent, LANGS);
  assert.equal(items.length, 1);
  assert.equal(crew.eventsOf("finding").length, 2);
  assert.deepEqual(crew.eventsOf("pair-clean"), [{ templateId: "welcome", customerId: "ordinary" }]);
  assert.deepEqual(crew.eventsOf("case-checked"), [{ caseId: "welcome", pairs: 3, settled: 0, findings: 2 }]);
});

test("a pair that misses a language is not settled clean", async () => {
  const { crew, sent } = await send();
  inspectPass(crew.deps, sent, [...LANGS, "fr"]);
  assert.equal(crew.eventsOf("pair-clean").length, 0);
});

test("catalogue messages used in emails are left to the renders", async () => {
  const { crew } = await send();
  const path = join(root, "web.po");
  const entry = (reference: string, msgid: string) => `#: ${reference}\nmsgid "${msgid}"\n\n`;
  writeFileSync(
    path,
    entry("packages/email/templates/a.tsx:3", "in an email '{a}'") +
      entry("packages/ui/b.tsx:1 packages/email/c.tsx:2", "in both '{b}'") +
      entry("apps/web/d.tsx:4", "in the app '{d}'"),
  );
  checkCatalogue(crew.deps, path);
  checkCatalogue(crew.deps, path);
  const parked = crew.eventsOf("parked");
  assert.equal(parked.length, 1);
  assert.match(String(parked[0]?.["reason"]), /in the app .*apps\/web\/d\.tsx:4/);
});

function summarising(summary: string | null): Agent {
  return {
    async run({ cwd }) {
      assert.deepEqual(readdirSync(cwd), ["report.md"]);
      if (summary === null) throw new Error("no agent");
      writeFileSync(join(cwd, "summary.txt"), summary);
      const result = { exitCode: 0, timedOut: false, resultFile: null, sessionId: null, costUsd: null };
      return { ...result, classification: null, quotaExceeded: false, finalText: "" };
    },
  };
}

async function reportWith(summary: string | null) {
  const { crew } = createNightCrew();
  const { log, ledger, stateDir } = crew.deps;
  log.event("run-start", {});
  const runsDir = join(stateDir, "runs");
  const path = await writeReport({
    runAs: createCrewAgents(summarising(summary), crew.traceFile, (error) => assert.fail(String(error))),
    log,
    ledger,
    runsDir,
    runId: "night-1",
    stateDir,
    startedAt: "2026-12-23",
    maxRequests: 5,
  });
  const built = buildReport({ log, ledger, startedAt: "2026-12-23" });
  return { crew, built, text: readFileSync(path, "utf8") };
}

test("the Reporter puts a summary with known numbers under the title", async () => {
  const { text } = await reportWith("Merged 0, parked 0.\nSpent $0.0000.\nAll <well>.");
  assert.match(text, /^# Morning report\n\n> Summary written by the agent; every number below/);
  assert.match(text, /> Merged 0, parked 0\.\n> Spent \$0\.0000\.\n> All &lt;well>\./);
});

test("the report's data, details and Markdown are built together", async () => {
  const { built, text } = await reportWith("");
  assert.equal(built.markdown, text);
  assert.equal(built.data.fixesMerged, 0);
  assert.deepEqual(built.details.fixed, []);
});

test("the Reporter keeps the report when the summary cannot be trusted", async () => {
  for (const summary of ["Merged 99.", "a\nb\nc\nd", "x".repeat(401), ""]) {
    const { text } = await reportWith(summary);
    assert.equal(text.includes("Summary written"), false, summary.slice(0, 20));
  }
  const failed = await reportWith(null);
  assert.match(failed.text, /^# Morning report/);
  assert.equal(failed.crew.eventsOf("crew-error")[0]?.["where"], "reporter");
});

test("the queue survives a restart and keeps the item in progress", () => {
  const path = join(root, "state", "queue.json");
  const second = { ...item, id: "0000000000000002" };
  const queue = createQueue(path);
  queue.add([item, second]);
  queue.markStarted(second.id);
  queue.add([{ ...second, before: "new" }, { ...item, before: "new" }]);
  const restarted = createQueue(path);
  assert.deepEqual(
    restarted.all().map(({ id, before }) => [id, before]),
    [
      [second.id, item.before],
      [item.id, "new"],
    ],
  );
  assert.equal(restarted.current()?.id, second.id);
  restarted.release(second.id);
  assert.equal(restarted.current(), null);
  restarted.done(item.id);
  restarted.done(second.id);
  assert.deepEqual(restarted.all(), []);
  assert.equal(existsSync(`${path}.tmp`), false);
  writeFileSync(path, JSON.stringify({ inProgress: null, items: [{ ...item, id: "../x" }] }));
  assert.throws(() => createQueue(path), /bad id/);
});
