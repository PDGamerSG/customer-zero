import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { groupFindings, inspect, loadTargetConfig, renderTarget } from "../src/target.ts";

const skip = process.env["TARGET_REPO"]
  ? false
  : "set TARGET_REPO (and TARGET_NODE) to a documenso clone to run this test";

function fromRoot(path: string): string {
  return fileURLToPath(new URL(`../${path}`, import.meta.url));
}

test("renders the scheduled reminder of the real target", { skip }, async (context) => {
  const dir = mkdtempSync(join(tmpdir(), "adapter-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = loadTargetConfig(fromRoot("targets/documenso.json"));
  const customers = ["ordinary", "no-name"];
  const result = await renderTarget(config, fromRoot("customers/customers.json"), join(dir, "out.jsonl"), {
    cases: ["document-reminder.scheduled"],
    customers,
  });

  assert.equal(result.ok, true, result.stderr);
  assert.equal(result.lines.length, customers.length * config.langs.length);
  for (const line of result.lines) {
    assert.ok("output" in line, "error" in line ? line.error : "");
    assert.match(line.markerOutput.text, /ZQX_recipientName_ZQX/);
    if (line.customerId === "ordinary") assert.match(line.output.text, /Maria Garcia/);
  }
  const items = groupFindings(inspect(result.lines));
  assert.ok(items.some(({ rule, field }) => rule === "empty-slot" && field === "recipientName"));
});
