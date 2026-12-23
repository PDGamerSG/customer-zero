import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeItem } from "../src/crew/judge.ts";
import { publicReason } from "../src/crew/public-reason.ts";
import { createFakeCrew, item } from "./fakes/fake-crew.ts";

const FIRST = "The greeting reads Hi , with no name.";
const LAST = "The template prints the name with no fallback.";
const SIGN_UP = "The sign-up form accepts an empty name.";
const HELD = "needs a private look by a person";

test("a sentence about single sign-on is dropped and the others stay in order", () => {
  const reason = `${FIRST} Single Sign-On copies the name as it is. ${LAST}`;
  assert.equal(publicReason(reason), `${FIRST} ${LAST}`);
});

test("a reason made only of private sentences is held for a person", () => {
  assert.equal(publicReason(`${SIGN_UP} Is SSO different? The OAuth callback skips it!`), HELD);
});

test("a reason with no private sentence is unchanged", () => {
  const reason = `${FIRST} Is it lost in welcome.tsx? Yes! ${LAST}`;
  assert.equal(publicReason(reason), reason);
});

test("every listed topic is dropped", () => {
  const topics = [
    "single sign-on", "sign-on", "SSO", "OAuth", "OpenID", "identity provider", "sign-up", "signup",
    "sign-in", "signin", "log in", "login", "callback", "claim", "schema", "validates", "validation",
    "sanitizes", "sanitises", "input rule", "admin", "administrator",
  ];
  for (const topic of topics) {
    assert.equal(publicReason(`${FIRST} Then the ${topic} does it. ${LAST}`), `${FIRST} ${LAST}`, topic);
  }
});

test("spaced, dashed, broken and inflected forms are dropped", () => {
  const sentences = [
    "The sign up form accepts it.",
    "They sign in there.",
    "They sign on there.",
    "Users who logged in see it.",
    "It fails while logging in.",
    "It shows when one logs in.",
    "The sign\u2011on copies it.",
    "The sign\u2010in copies it.",
    "They log\nin there.",
    "The identity\nprovider sends it.",
    "The single\nsign-on copies it.",
    "Authentication with a password works.",
    "The app authenticates them.",
    "An authenticated user sees it.",
    "It fails when signing in.",
    "Both logins and signups show it.",
  ];
  for (const sentence of sentences) {
    assert.equal(publicReason(`${FIRST} ${sentence} ${LAST}`), `${FIRST} ${LAST}`, sentence);
  }
});

test("words that only contain a topic are kept", () => {
  for (const sentence of ["The signing invite shows a blank.", "The dialog in the email is empty."]) {
    assert.equal(publicReason(sentence), sentence);
  }
});

test("a password email defect is kept", () => {
  const reason = "A user with no name receives a password-changed email whose greeting is empty.";
  assert.equal(publicReason(reason), reason);
});

test("password with sign-up is still dropped", () => {
  assert.equal(publicReason("Password sign-up requires a name."), HELD);
});

test("an admin's name is still dropped, as accepted", () => {
  assert.equal(publicReason("The team admin's name is missing."), HELD);
});

test("claim, sso and admin match as whole words or word starts only", () => {
  const reason = "The footer claims a lesson was missed. The badminton invite has no name.";
  assert.equal(publicReason(reason), reason);
});

test("the Judge's sign-up sentence reaches no event, handoff or stop reason", async () => {
  for (const verdict of ["real-defect", "needs-person"]) {
    const crew = createFakeCrew();
    crew.scripts.judge = ({ cwd }) =>
      crew.verdict({ verdict, file: "a.ts", line: 1, reason: `${FIRST} ${SIGN_UP}` }, cwd);

    const result = await judgeItem(crew.deps, item);

    assert.equal(result.verdict, verdict);
    assert.equal(result.reason, FIRST);
    assert.equal(result.handoff?.reason, FIRST);
    assert.equal(crew.eventsOf("verdict")[0]?.["reason"], FIRST);
    assert.equal(crew.eventsOf("handoff")[0]?.["reason"], FIRST);
    assert.equal(result.stop?.reason, verdict === "needs-person" ? `needs-person: ${FIRST}` : undefined);
    assert.doesNotMatch(JSON.stringify([result, crew.events()]), /sign-up/);
  }
});

test("the Judge's prompt says what the public reason may hold", async () => {
  const crew = createFakeCrew();
  await judgeItem(crew.deps, item);
  const prompt = crew.prompt(0);
  assert.match(prompt, /Describe only what the reader of the email sees/);
  assert.match(prompt, /one short clause with no detail/);
  assert.match(prompt, /Never name or describe sign-up, sign-in, single sign-on/);
  assert.match(prompt, /needs a private look by a person/);
});
