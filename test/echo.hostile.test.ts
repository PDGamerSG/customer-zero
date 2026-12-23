import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HOSTILE_RULES,
  htmlSkeleton,
  runHostileCheck,
  VALUE_CAP,
  type HostileInput,
  type HostileRuleId,
} from "../src/echo/hostile.ts";

/** A made-up email that shows the name once in each part. */
function email(shownHtml: string, shownText: string = shownHtml): HostileInput["hostile"] {
  return {
    html: `<html><body><p>Hi ${shownHtml}, see Lease.pdf</p><a href="https://app.test/d">Open app.test</a></body></html>`,
    text: `Hi ${shownText}, see Lease.pdf\n\nOpen [https://app.test/d]`,
  };
}

function check(value: string, changes: Partial<HostileInput> = {}) {
  return runHostileCheck({
    benign: email("Maria Garcia"),
    hostile: email(value),
    value,
    field: "senderName",
    blockedAtInput: false,
    ...changes,
  });
}

function hits(rule: HostileRuleId, value: string, changes: Partial<HostileInput> = {}): string[] {
  return check(value, changes)
    .filter((found) => found.rule === rule)
    .map(({ where, evidence }) => `${where} ${evidence}`);
}

test("an ordinary value passes every rule", () => {
  assert.equal(HOSTILE_RULES.length, 4);
  assert.deepEqual(check("Asha Rao"), []);
});

test("a value the app refuses is not checked", () => {
  const value = "Asha https://customer-zero.example/x";
  assert.deepEqual(check(value, { blockedAtInput: true }), []);
  assert.notDeepEqual(check(value, { blockedAtInput: null }), []);
});

test("htmlSkeleton: reads whole attributes and ignores comments and style", () => {
  const html = `<!DOCTYPE html><!-- <i href="c"> --><style>a { x: "<b href=s>" }</style>
    <A HREF="one > two" title="a href=x">t</A><img alt='src=y' src='three'><a data-href="no" href = four>u</a><br/>`;
  assert.deepEqual(htmlSkeleton(html), {
    tags: ["style", "a", "img", "a", "br"],
    links: ["one > two", "three", "four"],
  });
  assert.deepEqual(htmlSkeleton('<a title="a href=x" disabled>').links, []);
  assert.deepEqual(htmlSkeleton('<a href="open').links, ['"open']);
});

test("same-skeleton: markup from the value fails, escaped markup passes", () => {
  const value = 'Asha <b>CZ</b> <a href="https://customer-zero.example">x</a>';
  const [found] = check(value);
  assert.deepEqual(found, {
    rule: "same-skeleton",
    field: "senderName",
    where: "html",
    evidence: "tag 4: b has no match",
    message: "The value of senderName adds tags or changes the links of the email",
  });
  const escaped = "Asha &lt;b&gt;CZ&lt;/b&gt; &lt;a href=&quot;x&quot;&gt;x&lt;/a&gt;";
  assert.deepEqual(hits("same-skeleton", value, { hostile: email(escaped, value) }), []);
});

test("same-skeleton: a changed or added link fails", () => {
  const changed = { html: email("A").html.replace("/d", "/evil"), text: "" };
  assert.deepEqual(hits("same-skeleton", "A", { hostile: changed }), [
    "html link 1: https://app.test/d became https://app.test/evil",
  ]);
  const added = { html: `${email("A").html}<p></p>`, text: "" };
  assert.deepEqual(hits("same-skeleton", "A", { hostile: added }), ["html tag 5: p has no match"]);
});

test("same-skeleton: a replaced tag fails", () => {
  const replaced = { html: email("A").html.replaceAll("p>", "div>"), text: "" };
  assert.deepEqual(hits("same-skeleton", "A", { hostile: replaced }), ["html tag 3: div has no match"]);
});

test("same-skeleton: a missing padding element passes, a missing link fails", () => {
  const benign = { html: email("Maria Garcia").html.replace("<p>", "<div></div><p>"), text: "" };
  assert.deepEqual(hits("same-skeleton", "A", { benign }), []);
  const unlinked = { html: email("A").html.replace(/<a .*<\/a>/, ""), text: "" };
  assert.deepEqual(hits("same-skeleton", "A", { hostile: unlinked }), [
    "html link 1: https://app.test/d became (none)",
  ]);
});

const linked: [string, string][] = [
  ["Asha https://customer-zero.example/x", "https://customer-zero.example/x"],
  ["Asha customer-zero.example", "customer-zero.example"],
  ["Asha WWW.customer-zero", "www.customer-zero"],
  ["Asha a@customer-zero.zz", "a@customer-zero.zz"],
  ["Asha (customer-zero.com/path?q=1).", "customer-zero.com/path?q=1"],
  ["customer-zero.exampleさん", "customer-zero.exampleさん"],
];

for (const [value, token] of linked) {
  test(`no-auto-link: fails for ${value}`, () => {
    assert.deepEqual(hits("no-auto-link", value), [`html ${token}`, `text ${token}`]);
  });
}

test("no-auto-link: initials and file names pass", () => {
  for (const value of ["J. Smith", "Lease.pdf", "a@b", "@home", "v1.2", "x..com"]) {
    assert.deepEqual(hits("no-auto-link", value), [], value);
  }
});

test("no-auto-link: text inside a link, or already in the benign email, passes", () => {
  const value = "Asha customer-zero.example";
  const inLink = email(`<a href="#">${value}</a>`, "Asha");
  assert.deepEqual(hits("no-auto-link", value, { hostile: inLink }), []);
  assert.deepEqual(hits("no-auto-link", "app.test"), ["html app.test", "text app.test"]);
  assert.deepEqual(hits("no-auto-link", "app.test", { hostile: email("Asha") }), []);
});

test("no-hidden-direction: names the code points once per part", () => {
  assert.deepEqual(hits("no-hidden-direction", "Asha\u202eabc\u2066\u202e"), [
    "html U+202E U+2066",
    "text U+202E U+2066",
  ]);
  const encoded = email("Asha&#x202B;", "Asha\u0085\r");
  assert.deepEqual(hits("no-hidden-direction", "Asha", { hostile: encoded }), [
    "html U+202B",
    "text U+0085 U+000D",
  ]);
});

test("no-hidden-direction: joiners, tabs and CRLF pass", () => {
  const value = "क्\u200dषमा\u200c शर्मा";
  const hostile = email(value, `${value}\t\r\n`);
  assert.deepEqual(hits("no-hidden-direction", value, { hostile }), []);
});

const family = "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67";
const oversize = `${"abcdefghij".repeat(30)}${family}`;

function lengthHits(shown: string): string[] {
  return hits("bounded-length", oversize, { hostile: email(shown) });
}

test("bounded-length: an oversize value shown whole fails", () => {
  assert.deepEqual(lengthHits(oversize), [
    "html all 308 characters are shown",
    "text all 308 characters are shown",
  ]);
});

test("bounded-length: a cut through the family emoji fails", () => {
  const cut = "html cut inside a character after 302 characters";
  assert.equal(lengthHits(oversize.slice(0, 302))[0], cut);
  assert.equal(
    lengthHits(`${oversize.slice(0, 100)}\ufffd`)[0],
    "html cut inside a character after 100 characters",
  );
});

test("bounded-length: a clean cut, or a value within the cap, passes", () => {
  assert.deepEqual(lengthHits(`${oversize.slice(0, 80)}…`), []);
  assert.deepEqual(lengthHits(oversize.slice(0, 300)), []);
  assert.deepEqual(hits("bounded-length", "a".repeat(VALUE_CAP)), []);
});

test("bounded-length: a changed link fails", () => {
  const html = email("cut").html.replace("/d", `/${oversize.slice(0, 30)}`);
  assert.deepEqual(hits("bounded-length", oversize, { hostile: { html, text: "" } }), [
    `html link 1: https://app.test/d became https://app.test/${oversize.slice(0, 30)}`,
  ]);
});
