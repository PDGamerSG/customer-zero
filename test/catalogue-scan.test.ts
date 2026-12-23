import assert from "node:assert/strict";
import { test } from "node:test";
import { scanCatalogue } from "../src/catalogue-scan.ts";

function ids(...messages: string[]): string[] {
  const po = messages.map((message) => `msgid "${message}"\nmsgstr ""`).join("\n\n");
  return scanCatalogue(po).map(({ msgid }) => msgid);
}

test("reports a placeholder that quotes make literal", () => {
  const reported = ["'{documentName}'", "Sign '{0}' now", "'{a ''b'' {name}'", "'{name}"];
  assert.deepEqual(ids(...reported), reported);
});

test("accepts apostrophes and doubled quotes", () => {
  const fine = [
    "don't delete {name}",
    "''{name}''",
    "it's {name}'s turn",
    "'{' {name} '}'",
    "plain {name}",
  ];
  assert.deepEqual(ids(...fine), []);
});

test("reads references, continued strings, escapes and line numbers", () => {
  const po = [
    'msgid ""',
    'msgstr ""',
    "",
    "#: app/a.tsx:12",
    "#: app/b.tsx",
    'msgid ""',
    '"Delete \\"'+"'{name}'"+'\\"\\n"',
    '"from C:\\\\docs"',
    'msgstr ""',
    "",
    "#: app/gone.tsx",
    "",
    '#~ msgid "\'{old}\'"',
    '#~ msgstr ""',
    'msgid "\'{last}\'"',
  ].join("\r\n");
  assert.deepEqual(scanCatalogue(po), [
    {
      msgid: "Delete \"'{name}'\"\nfrom C:\\docs",
      references: ["app/a.tsx:12", "app/b.tsx"],
      line: 6,
    },
    { msgid: "'{last}'", references: [], line: 15 },
  ]);
});
