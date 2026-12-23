/** A sentence that holds one of these says how accounts are created or checked. Patterns ignore case. */
const PRIVATE_TOPICS = [
  "single sign-on",
  "sign-on",
  String.raw`\bsso\b`,
  "oauth",
  "openid",
  "identity provider",
  "sign-up",
  "signup",
  "sign-in",
  "signin",
  "log in",
  "login",
  "callback",
  String.raw`\bclaim\b`,
  "schema",
  "validat",
  "sanitiz",
  "sanitis",
  "input rule",
  String.raw`\badmin`,
];

const PRIVATE = new RegExp(PRIVATE_TOPICS.join("|"), "i");

const SENTENCE_BREAK = /(?<=[.!?])\s+/;

/** The Judge's reason as it may be published: without the sentences on a private topic. */
export function publicReason(reason: string): string {
  const kept = reason.split(SENTENCE_BREAK).filter((sentence) => !PRIVATE.test(sentence));
  return kept.join(" ").trim() || "needs a private look by a person";
}
