import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { TargetConfig } from "../src/target.ts";
import { createRenderCases } from "../src/tools/render.ts";

const root = mkdtempSync(join(tmpdir(), "render-"));
after(() => rmSync(root, { recursive: true, force: true }));

// Writes a line per customer and language; "broken" fails to render and "lost" gets no line.
const ADAPTER = `
import { appendFileSync } from "node:fs";
const option = (name) => process.argv[process.argv.indexOf(name) + 1];
for (const customerId of option("--only-customers").split(",")) {
  for (const lang of option("--langs").split(",")) {
    if (customerId === "lost") continue;
    const body = { html: "<p>Hi</p>", text: "Hi" };
    const rest = customerId === "broken" ? { error: "boom" } : { output: body, markerOutput: body, sampleDefaults: [] };
    const identity = { target: "app", caseId: "welcome", template: "t", caller: "c", templateHash: "h" };
    appendFileSync(option("--out"), JSON.stringify({ ...identity, customerId, lang, values: {}, ...rest }) + "\\n");
  }
}
if (option("--only-customers") === "crash") { console.error("went wrong"); process.exit(1); }
`;

const adapter = join(root, "adapter.mjs");
writeFileSync(adapter, ADAPTER);
const config = { name: "app", nodeBinary: process.execPath, adapter, langs: ["en"] } as TargetConfig;
const state = join(root, "state");
const out = join(state, "renders");
const render = createRenderCases(config, join(root, "customers.json"), state);
const input = { dir: root, caseId: "welcome", langs: ["en", "de"] };

test("renders a checkout and leaves no file behind", async () => {
  const lines = await render({ ...input, customers: ["ordinary", "broken"] });
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[0], {
    caseId: "welcome",
    customerId: "ordinary",
    lang: "en",
    html: "<p>Hi</p>",
    text: "Hi",
    findings: [],
  });
  assert.equal(lines[2]?.html, "");
  assert.deepEqual(lines[2]?.findings, [{ rule: "render-error", field: null, evidence: "boom" }]);
  assert.deepEqual(readdirSync(out), []);
});

const privateLog = () => readFileSync(join(state, "private/render-errors.log"), "utf8");

test("a missing line is named in our own words", async () => {
  await assert.rejects(render({ ...input, caseId: null, customers: ["ordinary", "lost"] }), {
    message: "Rendering failed: the adapter wrote 2 lines, no line for lost in en; see private/render-errors.log",
  });
});

test("the adapter's stderr stays out of the error and is kept privately", async () => {
  await assert.rejects(render({ ...input, customers: ["crash"] }), (error: Error) => {
    assert.match(error.message, /^Rendering failed: the adapter wrote 2 lines; see private/);
    return !error.message.includes("went wrong");
  });
  assert.match(privateLog(), /went wrong/);
});
