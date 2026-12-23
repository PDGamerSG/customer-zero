/** A sentence that holds one of these says how accounts are created or checked. Patterns ignore case. */
const PRIVATE_TOPICS = [
  // sign on, up and in: joined, spaced or with any dash; also "signs in", "signing up", "signups".
  String.raw`\bsign(?:s|ed|ing)?[\s\p{Pd}]*(?:on|up|in)s?\b`,
  // log in and login, but not "dialog in".
  String.raw`\blog(?:s|ged|ging)?[\s\p{Pd}]*ins?\b`,
  String.raw`\b(?:un|re)?authenticat`,
  String.raw`\bpassword`,
  String.raw`\bsso\b`,
  "oauth",
  "openid",
  String.raw`identity\s+provider`,
  "callback",
  String.raw`\bclaim\b`,
  "schema",
  "validat",
  "sanitiz",
  "sanitis",
  "input rule",
  String.raw`\badmin`,
];

const PRIVATE = new RegExp(PRIVATE_TOPICS.join("|"), "iu");

const SENTENCE_BREAK = /(?<=[.!?])\s+/;

/** The Judge's reason as it may be published: without the sentences on a private topic. */
export function publicReason(reason: string): string {
  // A line break inside a sentence must not hide a phrase.
  const isPublic = (sentence: string) => !PRIVATE.test(sentence.replaceAll(/\s+/g, " "));
  const kept = reason.split(SENTENCE_BREAK).filter(isPublic);
  return kept.join(" ").trim() || "needs a private look by a person";
}
