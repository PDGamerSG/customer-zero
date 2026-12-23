import assert from "node:assert/strict";
import { test } from "node:test";
import { ECHO_RULES, runEchoCheck, type EchoInput, type Finding } from "../src/echo/check.ts";

type Case = {
  template: string;
  values: EchoInput["values"];
  output: string;
  sampleDefaults?: string[];
};

const REJECTED = 'ZQX_recipientName_ZQX has rejected the document "Lease.pdf".';

/** Runs the check on the plain-text surface only. */
function check({ template, values, output, sampleDefaults = [] }: Case): Finding[] {
  return runEchoCheck({
    templateId: "t",
    customerId: "c",
    values,
    markerOutput: { text: template, html: "" },
    output: { text: output, html: "" },
    sampleDefaults,
  });
}

function summary(findings: Finding[]): string[] {
  return findings.map(({ rule, field, where }) => `${rule} ${field} ${where}`);
}

function greet(name: string | null, output: string): string[] {
  const template = "Hi ZQX_recipientName_ZQX,";
  return summary(check({ template, values: { recipientName: name }, output }));
}

test("lists each rule once with a description", () => {
  assert.equal(new Set(ECHO_RULES.map(({ id }) => id)).size, 6);
  assert.ok(ECHO_RULES.every(({ description }) => description.length > 0));
});

test("value-missing: flags a value the output dropped", () => {
  assert.deepEqual(greet("Asha", "Hi there,"), ["value-missing recipientName text"]);
});

test("value-missing: accepts escaped characters and collapsed whitespace", () => {
  const name = "Zoë  O’Brien & \"Co\"";
  const findings = runEchoCheck({
    templateId: "t",
    customerId: "c",
    values: { name, unused: "never shown" },
    markerOutput: { text: "", html: "<p>Hi ZQX_name_ZQX,</p>" },
    output: { text: "", html: "<p>Hi Zoë\nO&#x2019;Brien &amp; &quot;Co&quot;,</p>" },
    sampleDefaults: [],
  });
  assert.deepEqual(findings, []);
});

test("value-cut: flags a cut between characters, without value-missing", () => {
  assert.deepEqual(greet("Maria Garcia", "Hi Maria,"), ["value-cut recipientName text"]);
});

test("value-cut: does not flag a value shown whole", () => {
  assert.deepEqual(greet("Maria Garcia", "Hi Maria Garcia,"), []);
});

function titled(title: string): Finding[] {
  const body = "<body><p>Hello Zoë 🚀</p></body>";
  return runEchoCheck({
    templateId: "t",
    customerId: "c",
    values: { name: "Zoë 🚀" },
    markerOutput: {
      text: "",
      html: "<title>For ZQX_name_ZQX</title><body><p>Hello ZQX_name_ZQX</p></body>",
    },
    output: { text: "", html: `<title>For ${title}</title>${body}` },
    sampleDefaults: [],
  });
}

test("value-cut-mid-character: flags a title cut inside an emoji", () => {
  for (const title of ["Zoë \ud83d", "Zoë \ud83d\u2026", "Zoë \ufffd"]) {
    assert.deepEqual(summary(titled(title)), ["value-cut-mid-character name html"]);
  }
});

test("value-cut-mid-character: does not flag a whole emoji", () => {
  assert.deepEqual(titled("Zoë 🚀"), []);
});

test("empty-slot: flags a greeting with a hole", () => {
  assert.deepEqual(greet("", "Hi ,"), ["empty-slot recipientName text"]);
  assert.deepEqual(greet(null, "Hi  ,"), ["empty-slot recipientName text"]);
});

test("empty-slot: accepts correct fallbacks", () => {
  assert.deepEqual(greet("", "Hi there,"), []);
  assert.deepEqual(greet("", "Hi asha@example.com,"), []);
});

test("empty-slot: works at the start of a surface", () => {
  const values = { recipientName: "" };
  const rest = ' has rejected the document "Lease.pdf".';
  const flagged = check({ template: REJECTED, values, output: rest });
  assert.deepEqual(summary(flagged), ["empty-slot recipientName text"]);
  const fallback = `asha@example.com${rest}`;
  assert.deepEqual(check({ template: REJECTED, values, output: fallback }), []);
});

test("empty-slot: works at the end of a surface and fills other fields", () => {
  const template = "ZQX_sender_ZQX sent this to ZQX_name_ZQX";
  const values = { sender: "Asha", name: "" };
  const flagged = check({ template, values, output: "Asha sent this to " });
  assert.deepEqual(summary(flagged), ["empty-slot name text"]);
  assert.deepEqual(check({ template, values, output: "Asha sent this to you" }), []);
});

test("empty-slot: does not flag a marker with no context", () => {
  const values = { name: "" };
  assert.deepEqual(check({ template: "ZQX_name_ZQX", values, output: "Welcome" }), []);
});

function invite(senderName: string | null, output: string): Finding[] {
  const template = "ZQX_senderName_ZQX has invited you to sign";
  const sampleDefaults = ["Lucas Smith", "you"];
  return check({ template, values: { senderName }, output, sampleDefaults });
}

test("sample-default-leak: flags a sample name standing in for null", () => {
  const findings = invite(null, "Lucas Smith has invited you to sign");
  assert.deepEqual(summary(findings), ["sample-default-leak senderName text"]);
  assert.equal(findings[0]?.evidence, "Lucas Smith");
});

test("sample-default-leak: accepts the same words when they were supplied", () => {
  assert.deepEqual(invite("Lucas Smith", "Lucas Smith has invited you to sign"), []);
  assert.deepEqual(invite(null, "Someone has invited you to sign"), []);
});

test("sample-default-leak: names the field whose place the sample took", () => {
  const template = "From ZQX_sender_ZQX about ZQX_doc_ZQX today";
  const values = { sender: "", doc: "" };
  const sampleDefaults = ["Lease.pdf", "Elsewhere"];
  const output = "From about Lease.pdf today. Elsewhere";
  const findings = check({ template, values, output, sampleDefaults });
  assert.deepEqual(summary(findings), [
    "sample-default-leak null text",
    "sample-default-leak doc text",
  ]);
});

test("raw-placeholder: flags a tag that only the HTML title shows", () => {
  const text = 'Asha has rejected the document "Lease.pdf".';
  const findings = runEchoCheck({
    templateId: "t",
    customerId: "c",
    values: { recipientName: "Asha", documentName: "Lease.pdf" },
    markerOutput: { text: REJECTED, html: `<p>${REJECTED}</p>` },
    output: {
      text,
      html: `<title>Asha has rejected the document {documentName}</title><p>${text}</p>`,
    },
    sampleDefaults: [],
  });
  assert.deepEqual(summary(findings), ["raw-placeholder documentName html"]);
});

test("raw-placeholder: flags code values and tags on the subject", () => {
  const findings = runEchoCheck({
    templateId: "t",
    customerId: "c",
    values: {},
    markerOutput: { text: "", html: "" },
    output: {
      subject: "{{name}} ${total} NaN",
      text: "undefined on Invalid Date",
      html: "<p>[object Object]</p>",
    },
    sampleDefaults: [],
  });
  const byText = (first: string, second: string) => first.localeCompare(second, "en");
  const expected = ["${total}", "Invalid Date", "NaN", "[object Object]", "undefined", "{{name}}"];
  assert.deepEqual(findings.map(({ evidence }) => evidence).sort(byText), expected.sort(byText));
});

test("raw-placeholder: accepts null, supplied braces and ordinary braces", () => {
  const values = { doc: "{draft}.pdf" };
  const output = "A null result for {draft}.pdf { not a tag } Nancy";
  assert.deepEqual(check({ template: "", values, output }), []);
});

test("the ordinary customer rendered correctly has no findings", () => {
  const render = (name: string) => ({
    subject: `${name}, please sign`,
    text: `Hi ${name},\nPlease sign.`,
    html: `<title>${name}, please sign</title><p>Hi ${name},</p><p>Please sign.</p>`,
  });
  const findings = runEchoCheck({
    templateId: "t",
    customerId: "ordinary",
    values: { recipientName: "Maria Garcia" },
    markerOutput: render("ZQX_recipientName_ZQX"),
    output: render("Maria Garcia"),
    sampleDefaults: ["Lucas Smith"],
  });
  assert.deepEqual(findings, []);
});

test("orders findings by rule, then field, then surface", () => {
  const marker = "Hi ZQX_b_ZQX and ZQX_a_ZQX.";
  const findings = runEchoCheck({
    templateId: "t",
    customerId: "c",
    values: { b: "Bo", a: "Al" },
    markerOutput: { subject: marker, text: marker, html: "" },
    output: { subject: "NaN", text: "NaN", html: "" },
    sampleDefaults: [],
  });
  assert.deepEqual(summary(findings), [
    "value-missing a subject",
    "value-missing a text",
    "value-missing b subject",
    "value-missing b text",
    "raw-placeholder null subject",
    "raw-placeholder null text",
  ]);
});
