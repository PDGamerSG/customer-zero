import assert from "node:assert/strict";
import { test } from "node:test";
import { cases, type CaseContext, type CaseData } from "../adapters/documenso/cases.mjs";

const context: CaseContext = {
  lang: "en",
  translate: async (message, values) => `${values["inviterName"]}|${message}`,
  renderCustomEmailTemplate: (template) => template,
  actionVerb: async () => "Sign",
  webappUrl: "http://localhost:3000",
  senderEmail: "sender@example.com",
  recipientEmail: "recipient@example.com",
};

async function propsOf(id: string, data: CaseData): Promise<Record<string, unknown>> {
  const found = cases.find((testCase) => testCase.id === id);
  assert.ok(found, `no case ${id}`);
  return { ...(await found.props(data, context)) };
}

test("every case has a unique id, a template, a component and a caller", () => {
  assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length);
  for (const { id, template, component, caller } of cases) {
    assert.ok(template.endsWith(`/${id.split(".")[0]}.tsx`), id);
    assert.ok(component, id);
    assert.ok(caller.file.startsWith("packages/"), id);
    assert.ok(caller.occurrence >= 1, id);
  }
});

test("every case builds props from filled and from empty data", async () => {
  for (const { id, fields } of cases) {
    for (const value of ["x", ""]) {
      const data = Object.fromEntries(Object.keys(fields).map((key) => [key, value]));
      assert.ok(await propsOf(id, data), id);
    }
  }
});

test("props apply the caller's fallback to a missing name", async () => {
  const invite = await propsOf("document-invite.first-send", { inviterName: null });
  assert.equal(invite["inviterName"], undefined);
  const bulk = await propsOf("bulk-send-complete.owner", { userName: "" });
  assert.equal(bulk["userName"], "sender@example.com");
  const member = await propsOf("organisation-invite.member", { senderName: null });
  assert.equal(member["senderName"], "");
  const reminder = await propsOf("document-reminder.scheduled", { recipientName: "" });
  assert.equal(reminder["recipientName"], "");
});

test("organisation invites differ in what replaces a missing inviter name", async () => {
  const first = await propsOf("document-invite.first-send-organisation", { inviterName: null });
  const again = await propsOf("document-invite.resend-organisation", { inviterName: null });
  assert.match(String(first["customBody"]), /^\|/);
  assert.match(String(again["customBody"]), /^sender@example\.com\|/);
});
