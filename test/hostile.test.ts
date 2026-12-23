import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HOSTILE_RULES } from "../src/echo/hostile.ts";
import {
  groupFindings,
  inspect,
  inspectHostile,
  renderTarget,
  writePrivateFindings,
  type RenderErrorLine,
  type RenderLine,
  type TargetLine,
} from "../src/target.ts";

const dir = mkdtempSync(join(tmpdir(), "hostile-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const identity = {
  target: "demo",
  caseId: "invite",
  template: "invite.tsx",
  caller: "send.ts",
  lang: "en",
  templateHash: "hash-1",
};

function line(customerId: string, name: string | null, changes: Partial<RenderLine> = {}): RenderLine {
  const body = (shown: string) => ({ html: `<p>Hi ${shown}</p>`, text: `Hi ${shown}` });
  return {
    ...identity,
    customerId,
    customerKind: customerId.startsWith("hostile") ? "hostile" : "awkward",
    values: { senderName: name, documentName: "Lease.pdf" },
    blockedAtInput: { senderName: false, documentName: null },
    output: body(name ?? ""),
    markerOutput: body("ZQX_senderName_ZQX"),
    sampleDefaults: [],
    ...changes,
  };
}

function failed(customerId: string, name: string): RenderErrorLine {
  const { output, markerOutput, sampleDefaults, ...rest } = line(customerId, name);
  return { ...rest, error: "TypeError: boom" };
}

const ordinary = line("ordinary", "Maria Garcia");
const linkName = "Asha customer-zero.example";
const hostileLink = line("hostile-link", linkName);
const refused = { senderName: true, documentName: null };

test("inspect: hostile lines are skipped, errors included", () => {
  assert.deepEqual(inspect([hostileLink, failed("hostile-link", linkName)]), []);
});

test("inspect: a refused value of an ordinary or awkward customer is a finding", () => {
  const [found, ...others] = inspect([line("emoji", "Zoë", { blockedAtInput: refused })]);
  assert.equal(others.length, 0);
  assert.deepEqual(found, {
    ...identity,
    customerId: "emoji",
    rule: "rejected-at-input",
    field: "senderName",
    where: null,
    evidence: "Zoë",
    message: "The app refuses this value of senderName",
  });
});

test("inspect: refusing an empty name is right, and echo rules still run", () => {
  for (const name of [null, " "]) {
    const found = inspect([line("no-name", name, { blockedAtInput: refused })]);
    assert.ok(found.every(({ rule }) => rule !== "rejected-at-input"));
  }
  const markerOutput = { html: "", text: "Hi ZQX_senderName_ZQX, sign" };
  const output = { html: "", text: "Hi , sign" };
  const empty = line("no-name", "", { markerOutput, output, blockedAtInput: refused });
  assert.deepEqual(inspect([empty]).map(({ rule }) => rule), ["empty-slot"]);
});

test("renderTarget: the new keys are optional but must have the right types", async () => {
  const { customerKind, blockedAtInput, ...old } = ordinary;
  const content = [
    old,
    ordinary,
    { ...ordinary, customerKind: "odd" },
    { ...ordinary, blockedAtInput: { senderName: "yes" } },
    { ...ordinary, blockedAtInput: [] },
  ].map((entry) => JSON.stringify(entry));
  const adapter = join(dir, "adapter.mjs");
  writeFileSync(
    adapter,
    `import { writeFileSync } from "node:fs";
    writeFileSync(process.argv[process.argv.indexOf("--out") + 1], ${JSON.stringify(content.join("\n"))});`,
  );
  const config = {
    name: "demo",
    repoPath: dir,
    nodeBinary: process.execPath,
    adapter,
    testCommand: "npm test",
    forkRepo: "me/app",
    baseBranch: "main",
    langs: ["en"],
  };
  const result = await renderTarget(config, "customers.json", join(dir, "out.jsonl"));
  assert.deepEqual(result.lines, [old, ordinary]);
  for (const number of [3, 4, 5]) assert.match(result.stderr, new RegExp(`broken line ${number}`));
  assert.deepEqual(inspect(result.lines), []);
});

test("inspectHostile: counts passed and blocked checks", () => {
  const lines = [
    ordinary,
    line("hostile-plain", "Asha Rao"),
    line("hostile-link", linkName, { blockedAtInput: refused }),
    line("hostile-blank", " "),
    line("emoji", "customer-zero.example"),
  ];
  assert.deepEqual(inspectHostile(lines), { passed: 1, blockedAtInput: 1, findings: [] });
});

test("inspectHostile: a finding carries the line's identity", () => {
  const unknown = line("hostile-link", linkName, { blockedAtInput: undefined });
  const report = inspectHostile([ordinary, unknown]);
  assert.equal(report.passed, 0);
  assert.deepEqual(report.findings[0], {
    ...identity,
    customerId: "hostile-link",
    rule: "no-auto-link",
    field: "senderName",
    where: "html",
    evidence: "customer-zero.example",
    message: "The value of senderName shows as text that becomes a link",
  });
});

test("inspectHostile: only the ordinary line of the same language is compared", () => {
  const report = inspectHostile([{ ...ordinary, lang: "de" }, hostileLink]);
  assert.deepEqual(
    report.findings.map(({ rule, field, evidence }) => [rule, field, evidence]),
    [
      ["not-checked", "senderName", "The ordinary render is missing"],
      ["not-checked", "documentName", "The ordinary render is missing"],
    ],
  );
  assert.equal(report.passed, 0);
});

test("inspectHostile: a failed render is not checked, unless the value is refused", () => {
  const cases: [TargetLine[], string][] = [
    [[failed("ordinary", "Maria Garcia"), hostileLink], "The ordinary render failed"],
    [[ordinary, failed("hostile-link", linkName)], "The hostile render failed"],
  ];
  for (const [lines, reason] of cases) {
    const { passed, findings } = inspectHostile(lines);
    assert.equal(passed, 0);
    assert.deepEqual(
      findings.map(({ rule, where, evidence }) => [rule, where, evidence]),
      [["not-checked", null, reason]],
    );
  }
  const blocked = { ...failed("hostile-link", linkName), blockedAtInput: refused };
  assert.deepEqual(inspectHostile([ordinary, blocked]), {
    passed: 0,
    blockedAtInput: 1,
    findings: [],
  });
});

test("writePrivateFindings: appends private lines, and writes nothing for none", async () => {
  const run = join(dir, "run", "one");
  await writePrivateFindings(run, []);
  assert.equal(existsSync(run), false);
  const { findings } = inspectHostile([ordinary, hostileLink]);
  await writePrivateFindings(run, findings);
  await writePrivateFindings(run, findings);
  const file = join(run, "private", "hostile-findings.jsonl");
  const written = readFileSync(file, "utf8").trimEnd().split("\n");
  assert.deepEqual(written.map((text) => JSON.parse(text)), [...findings, ...findings]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(run, "private")).mode & 0o777, 0o700);
});

test("privacy: nothing about hostile customers reaches findings or work items", () => {
  const hostile = [
    hostileLink,
    line("hostile-direction", "Asha\u202eabc"),
    line("hostile-markup", "Asha <b>CZ</b>"),
    line("hostile-oversize", "abcdefghij".repeat(30), { blockedAtInput: refused }),
  ];
  const lines: TargetLine[] = [ordinary, line("emoji", "Zoë", { blockedAtInput: refused }), ...hostile];
  lines.push(failed("hostile-link", linkName));
  assert.ok(inspectHostile(lines).findings.length > 0);
  const found = inspect(lines);
  assert.ok(found.length > 0);
  const secrets = [
    ...hostile.flatMap(({ customerId, values }) => [customerId, values["senderName"] ?? ""]),
    ...HOSTILE_RULES.map(({ id }) => id),
    "not-checked",
  ];
  for (const published of [JSON.stringify(found), JSON.stringify(groupFindings(found))]) {
    for (const secret of secrets) {
      assert.ok(!published.includes(JSON.stringify(secret).slice(1, -1)), secret);
    }
  }
});
