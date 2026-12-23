import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  groupFindings,
  inspect,
  loadTargetConfig,
  renderTarget,
  type RenderErrorLine,
  type RenderLine,
  type TargetConfig,
  type TargetFinding,
} from "../src/target.ts";

const dir = mkdtempSync(join(tmpdir(), "target-"));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, "targets"));

const valid = {
  name: "demo",
  repoPath: "../app",
  nodeBinary: "$TARGET_NODE",
  adapter: "adapters/demo.mjs",
  langs: ["en", "de"],
  testCommand: "npm test",
  forkRepo: "me/app",
  baseBranch: "main",
};

function configFile(content: unknown): string {
  const path = join(dir, "targets", "demo.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

function renderLine(changes: Partial<RenderLine> = {}): RenderLine {
  return {
    target: "demo",
    caseId: "invite",
    template: "invite.tsx",
    caller: "send.ts",
    customerId: "no-name",
    lang: "en",
    values: { recipientName: "" },
    markerOutput: { html: "", text: "Hi ZQX_recipientName_ZQX, please sign" },
    output: { html: "", text: "Hi , please sign" },
    sampleDefaults: [],
    templateHash: "hash-1",
    ...changes,
  };
}

const errorLine: RenderErrorLine = {
  target: "demo",
  caseId: "invite",
  template: "invite.tsx",
  caller: "send.ts",
  customerId: "emoji",
  lang: "en",
  values: { recipientName: "Zoë" },
  templateHash: "hash-2",
  error: "TypeError: boom\n    at render",
};

test("loadTargetConfig: resolves paths and the node placeholder", () => {
  const config = loadTargetConfig(configFile(valid), {});
  assert.deepEqual(config, {
    ...valid,
    nodeBinary: "node",
    repoPath: join(dir, "../app"),
    adapter: join(dir, "adapters/demo.mjs"),
  });
});

test("loadTargetConfig: takes TARGET_NODE and TARGET_REPO from the environment", () => {
  const env = { TARGET_NODE: "/opt/node", TARGET_REPO: "/srv/app" };
  const config = loadTargetConfig(configFile(valid), env);
  assert.equal(config.nodeBinary, "/opt/node");
  assert.equal(config.repoPath, "/srv/app");
  const written = loadTargetConfig(configFile({ ...valid, nodeBinary: "node24" }), env);
  assert.equal(written.nodeBinary, "node24");
});

test("loadTargetConfig: names the missing or wrong key", () => {
  const cases: [unknown, RegExp][] = [
    [{ ...valid, forkRepo: undefined }, /"forkRepo"/],
    [{ ...valid, name: " " }, /"name"/],
    [{ ...valid, langs: [] }, /"langs"/],
    [{ ...valid, langs: ["en", 2] }, /"langs"/],
    [[valid], /must hold an object/],
    ["{", /Cannot read target file/],
  ];
  for (const [content, message] of cases) {
    assert.throws(() => loadTargetConfig(configFile(content), {}), message);
  }
});

test("loadTargetConfig: reads the project's Documenso target", () => {
  const path = fileURLToPath(new URL("../targets/documenso.json", import.meta.url));
  const config = loadTargetConfig(path, {});
  assert.equal(config.name, "documenso");
  assert.deepEqual(config.langs, ["en", "de", "fr", "ja"]);
});

let adapters = 0;

/** A target whose adapter is a tiny script; `out` and `args` are ready for it to use. */
function fakeTarget(script: string): TargetConfig {
  adapters += 1;
  const adapter = join(dir, `adapter-${adapters}.mjs`);
  const header = [
    'import { writeFileSync } from "node:fs";',
    "const args = process.argv.slice(2);",
    'const out = args[args.indexOf("--out") + 1];',
  ].join("\n");
  writeFileSync(adapter, `${header}\n${script}`);
  return { ...valid, repoPath: dir, nodeBinary: process.execPath, adapter };
}

function writes(content: string): string {
  return `writeFileSync(out, ${JSON.stringify(content)});`;
}

const goodLines = `${JSON.stringify(renderLine())}\n${JSON.stringify(errorLine)}\n`;
const outFile = join(dir, "out.jsonl");

test("renderTarget: returns the lines the adapter wrote", async () => {
  const result = await renderTarget(fakeTarget(writes(goodLines)), "customers.json", outFile);
  assert.deepEqual(result, { ok: true, lines: [renderLine(), errorLine], stderr: "" });
});

test("renderTarget: passes absolute paths and the optional filters", async () => {
  const script = "process.stderr.write(JSON.stringify(args)); writeFileSync(out, '');";
  const config = fakeTarget(script);
  const options = { cases: ["a", "b"], customers: ["emoji"] };
  const { ok, stderr } = await renderTarget(config, "customers.json", outFile, options);
  assert.equal(ok, true);
  assert.deepEqual(JSON.parse(stderr), [
    "--repo",
    dir,
    "--target",
    "demo",
    "--customers",
    join(process.cwd(), "customers.json"),
    "--langs",
    "en,de",
    "--out",
    outFile,
    "--cases",
    "a,b",
    "--only-customers",
    "emoji",
  ]);
});

test("renderTarget: a non-zero exit keeps the lines and the reason", async () => {
  const script = `${writes(goodLines)} console.error("adapter broke"); process.exit(3);`;
  const result = await renderTarget(fakeTarget(script), "customers.json", outFile);
  assert.equal(result.ok, false);
  assert.equal(result.lines.length, 2);
  assert.match(result.stderr, /adapter broke/);
  assert.match(result.stderr, /Command failed/);
});

test("renderTarget: skips a half-written or misshapen line", async () => {
  const content = `${goodLines}{"target":"demo"}\n{"target":"de`;
  const result = await renderTarget(fakeTarget(writes(content)), "customers.json", outFile);
  assert.equal(result.ok, false);
  assert.equal(result.lines.length, 2);
  assert.match(result.stderr, /broken line 3/);
  assert.match(result.stderr, /broken line 4/);
});

test("renderTarget: kills an adapter that runs too long", async () => {
  const script = `${writes(goodLines)} setInterval(() => {}, 1000);`;
  const options = { timeoutMs: 2000 };
  const result = await renderTarget(fakeTarget(script), "customers.json", outFile, options);
  assert.equal(result.ok, false);
  assert.equal(result.lines.length, 2);
  assert.match(result.stderr, /timed out after 2000 ms/);
});

test("renderTarget: reports a missing binary", async () => {
  const config = { ...fakeTarget(""), nodeBinary: join(dir, "no-such-node") };
  const result = await renderTarget(config, "customers.json", outFile);
  assert.equal(result.ok, false);
  assert.match(result.stderr, /ENOENT/);
});

test("renderTarget: never reads a stale output file", async () => {
  writeFileSync(outFile, goodLines);
  const result = await renderTarget(fakeTarget(""), "customers.json", outFile);
  assert.equal(result.ok, false);
  assert.deepEqual(result.lines, []);
  assert.match(result.stderr, /Cannot read output file/);
});

test("renderTarget: does not reject when the old output cannot be removed", async () => {
  const result = await renderTarget(fakeTarget(""), "customers.json", dir);
  assert.equal(result.ok, false);
  assert.match(result.stderr, /Cannot run the adapter/);
});

test("inspect: adds the line's identity to each echo finding", () => {
  const [found, ...others] = inspect([renderLine()]);
  assert.equal(others.length, 0);
  assert.deepEqual(found, {
    rule: "empty-slot",
    field: "recipientName",
    where: "text",
    // The checker keeps 12 characters on each side of a slot.
    evidence: "Hi , please sig",
    message: "Nothing fills the place of recipientName",
    target: "demo",
    caseId: "invite",
    template: "invite.tsx",
    caller: "send.ts",
    customerId: "no-name",
    lang: "en",
    templateHash: "hash-1",
  });
});

test("inspect: a render error becomes one finding", () => {
  const [found] = inspect([errorLine]);
  assert.equal(found?.rule, "render-error");
  assert.equal(found?.field, null);
  assert.equal(found?.where, null);
  assert.equal(found?.evidence, "TypeError: boom");
});

test("inspect and groupFindings: one item for an empty name", () => {
  const lines = [renderLine(), renderLine({ customerId: "missing-name", values: { recipientName: null } })];
  const [item, ...others] = groupFindings(inspect(lines));
  assert.equal(others.length, 0);
  assert.equal(item?.rule, "empty-slot");
  assert.equal(item?.field, "recipientName");
  assert.match(item?.id ?? "", /^[\da-f]{16}$/);
  assert.equal(item?.before, "Hi , please sig");
  assert.deepEqual(item?.customers, ["missing-name", "no-name"]);
  assert.deepEqual(item?.templateHashes, { "missing-name": "hash-1", "no-name": "hash-1" });
});

function finding(changes: Partial<TargetFinding>): TargetFinding {
  return {
    rule: "raw-placeholder",
    field: null,
    where: "text",
    evidence: "undefined",
    message: "m",
    target: "demo",
    caseId: "invite",
    template: "invite.tsx",
    caller: "send.ts",
    customerId: "emoji",
    lang: "de",
    templateHash: "h",
    ...changes,
  };
}

test("groupFindings: gives the same items for any input order", () => {
  const findings = [
    finding({}),
    finding({ lang: "en", evidence: "NaN", customerId: "tamil" }),
    finding({ lang: "en", evidence: "NaN", customerId: "tamil", where: "html" }),
    finding({ rule: "render-error", where: null, evidence: "boom" }),
    finding({ caseId: "a-first", field: "name", rule: "value-cut" }),
  ];
  const items = groupFindings(findings);
  assert.deepEqual(groupFindings([...findings].reverse()), items);
  assert.deepEqual(groupFindings([...findings.slice(2), ...findings.slice(0, 2)]), items);
  assert.deepEqual(
    items.map(({ caseId, rule }) => `${caseId} ${rule}`),
    ["a-first value-cut", "invite raw-placeholder", "invite render-error"],
  );
  const [, raw, failed] = items;
  assert.equal(raw?.before, "NaN");
  assert.deepEqual(raw?.langs, ["de", "en"]);
  assert.deepEqual(raw?.where, ["html", "text"]);
  assert.deepEqual(raw?.occurrences, [
    { customerId: "emoji", lang: "de" },
    { customerId: "tamil", lang: "en" },
  ]);
  assert.deepEqual(failed?.where, []);
});

test("groupFindings: cuts the quote between graphemes", () => {
  const evidence = `${"a".repeat(158)}👩‍🚀 and more`;
  const [item] = groupFindings([finding({ evidence })]);
  assert.equal(item?.before, "a".repeat(158));
});
