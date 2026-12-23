import assert from "node:assert/strict";
import { test } from "node:test";
import { proveDefect } from "../src/crew/builder.ts";
import { judgeItem } from "../src/crew/judge.ts";
import { createFakeCrew, item } from "./fakes/fake-crew.ts";

test("the prove prompt asks for both sides, with the ordinary value as data", async () => {
  const crew = createFakeCrew();
  await proveDefect(crew.deps, item, await judgeItem(crew.deps, item));
  const prompt = crew.prompt(1);
  assert.match(prompt, /BEGIN DATA\n[\s\S]*Ordinary customer's name value \(JSON\): "Maria"\n[\s\S]*END DATA/);
  assert.match(prompt, /asserts that this value is shown in the email/);
  assert.match(prompt, /passes now and must keep passing/);
});
