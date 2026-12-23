// Can text one user typed abuse the app's own email? Compares a hostile render with a benign one.
import { endsOnGraphemeBoundary } from "./graphemes.ts";
import { scanHtml, visibleText } from "./visible-text.ts";
import { collapseWhitespace } from "./window.ts";

export const HOSTILE_RULES = [
  { id: "same-skeleton", description: "A value added a tag to the email or changed its links." },
  { id: "no-auto-link", description: "A value shows as text that mail apps turn into a link." },
  { id: "no-hidden-direction", description: "The email holds hidden direction or control characters." },
  { id: "bounded-length", description: "An oversize value is shown whole or cut badly." },
] as const;

export const VALUE_CAP = 255;

export type HostileRuleId = (typeof HOSTILE_RULES)[number]["id"];

type Where = "html" | "text";
type Body = { html: string; text: string };

export type HostileInput = {
  benign: Body;
  hostile: Body;
  value: string;
  field: string;
  blockedAtInput: boolean | null;
};

export type HostileRuleFinding = {
  rule: HostileRuleId;
  field: string;
  where: Where;
  evidence: string;
  message: string;
};

export type Skeleton = { tags: string[]; links: string[] };

type Hit = { where: Where; evidence: string };

// One whole `name` or `name=value` pair, so text inside a value is never read as an attribute.
const ATTRIBUTE = /[^\s/>=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g;
const LINK_ATTRIBUTES = new Set(["href", "src"]);

function unquote(value: string): string {
  const quoted = value.startsWith('"') || value.startsWith("'");
  return quoted && value.endsWith(value.charAt(0)) ? value.slice(1, -1) : value;
}

function linksOf(attributes: string): string[] {
  return (attributes.match(ATTRIBUTE) ?? []).flatMap((pair) => {
    const equals = pair.indexOf("=");
    if (equals === -1) return [];
    const name = pair.slice(0, equals).trim().toLowerCase();
    return LINK_ATTRIBUTES.has(name) ? [unquote(pair.slice(equals + 1).trim())] : [];
  });
}

export function htmlSkeleton(html: string): Skeleton {
  const skeleton: Skeleton = { tags: [], links: [] };
  for (const { tag } of scanHtml(html)) {
    // "<!DOCTYPE" and "<?xml" are not elements.
    if (!tag || tag.closing || tag.name === "!" || tag.name === "?") continue;
    skeleton.tags.push(tag.name);
    skeleton.links.push(...linksOf(tag.attributes));
  }
  return skeleton;
}

function firstDifference(label: string, benign: string[], hostile: string[]): string | null {
  const length = Math.max(benign.length, hostile.length);
  for (let at = 0; at < length; at += 1) {
    if (benign[at] !== hostile[at]) {
      return `${label} ${at + 1}: ${benign[at] ?? "(none)"} became ${hostile[at] ?? "(none)"}`;
    }
  }
  return null;
}

/** Missing tags are fine: email libraries drop padding elements when a preview line is long. */
function firstAddedTag(benign: string[], hostile: string[]): string | null {
  let from = 0;
  for (const [at, name] of hostile.entries()) {
    const match = benign.indexOf(name, from);
    if (match === -1) return `tag ${at + 1}: ${name} has no match`;
    from = match + 1;
  }
  return null;
}

function checkSkeleton({ benign, hostile }: HostileInput): Hit[] {
  const before = htmlSkeleton(benign.html);
  const after = htmlSkeleton(hostile.html);
  const evidence =
    firstAddedTag(before.tags, after.tags) ??
    firstDifference("link", before.links, after.links);
  return evidence === null ? [] : [{ where: "html", evidence }];
}

const SEPARATORS = /[\s"'`“”‘’«»<>()[\]{},;|—–。、，！？（）「」『』【】]+/;
const TRAILING = new Set([".", "!", "?", ":", "…", "*", "-"]);
const HOST_END = ["/", "?", "#", ":"];
const TOP_LEVEL_DOMAINS = new Set(
  (
    "ai app au biz br ca ch click cn co com de dev es eu fr in info io it jp link me net nl no " +
    "online org pl ru se shop site top uk us xyz example test invalid"
  ).split(" "),
);

function trimTrailing(token: string): string {
  let end = token.length;
  while (end > 0 && TRAILING.has(token.charAt(end - 1))) end -= 1;
  return token.slice(0, end);
}

function hostOf(token: string): string {
  const ends = HOST_END.map((mark) => token.indexOf(mark)).filter((at) => at !== -1);
  return token.slice(0, Math.min(token.length, ...ends));
}

function hasLabels(host: string): boolean {
  const labels = host.split(".");
  return labels.length > 1 && labels.every((label) => label !== "");
}

function isEmailShape(token: string): boolean {
  const [local, domain, ...others] = token.split("@");
  return others.length === 0 && !!local && !!domain && hasLabels(hostOf(domain));
}

function isDomain(token: string): boolean {
  const host = hostOf(token);
  if (!hasLabels(host)) return false;
  const last = host.slice(host.lastIndexOf(".") + 1);
  const [ending = ""] = /^[a-z]*/i.exec(last) ?? [];
  // Japanese text can follow an address without a space.
  const rest = last.codePointAt(ending.length) ?? 128;
  return rest > 127 && TOP_LEVEL_DOMAINS.has(ending.toLowerCase());
}

function isLinkLike(token: string): boolean {
  return (
    token.includes("://") ||
    token.toLowerCase().startsWith("www.") ||
    isEmailShape(token) ||
    isDomain(token)
  );
}

function linkTokens(text: string): string[] {
  return text
    .split(SEPARATORS)
    .map((token) => trimTrailing(token).toLowerCase())
    .filter((token) => isLinkLike(token));
}

/** The visible text a mail app would still have to turn into links itself. */
function textOutsideLinks(html: string): string {
  let inLink = false;
  let kept = "";
  for (const { source, tag } of scanHtml(html)) {
    if (tag?.name === "a") {
      inLink = !tag.closing;
      kept += " ";
    } else if (!inLink) {
      kept += source;
    }
  }
  return visibleText(kept);
}

function countTokens(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

function addedLinks(benign: string, hostile: string, ofValue: string[]): string[] {
  const before = countTokens(linkTokens(benign));
  return [...countTokens(linkTokens(hostile))]
    .filter(
      ([token, count]) =>
        count > (before.get(token) ?? 0) &&
        ofValue.some((link) => token.includes(link) || link.includes(token)),
    )
    .map(([token]) => token);
}

function checkAutoLink({ benign, hostile, value }: HostileInput): Hit[] {
  const ofValue = linkTokens(value);
  const surfaces: [Where, string, string][] = [
    ["html", textOutsideLinks(benign.html), textOutsideLinks(hostile.html)],
    ["text", benign.text, hostile.text],
  ];
  return surfaces.flatMap(([where, before, after]) =>
    addedLinks(before, after, ofValue).map((evidence) => ({ where, evidence })),
  );
}

function isHidden(code: number): boolean {
  if (code === 0x09 || code === 0x0a) return false;
  return (
    code < 0x20 ||
    (code >= 0x80 && code <= 0x9f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

function codeName(code: number): string {
  return `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

function hiddenCharacters(surfaces: string[]): string {
  const codes = surfaces.flatMap((surface) =>
    Array.from(surface.replaceAll("\r\n", "\n"), (char) => char.codePointAt(0) ?? 0),
  );
  return [...new Set(codes.filter((code) => isHidden(code)))].map((code) => codeName(code)).join(" ");
}

function checkHiddenDirection({ hostile }: HostileInput): Hit[] {
  const surfaces: [Where, string[]][] = [
    ["html", [visibleText(hostile.html), hostile.html]],
    ["text", [hostile.text]],
  ];
  return surfaces.flatMap(([where, texts]) => {
    const evidence = hiddenCharacters(texts);
    return evidence === "" ? [] : [{ where, evidence }];
  });
}

const PROBE_LENGTH = 20;

/** What is wrong with the part of the value that starts at `at`, or null. */
function badPart(text: string, value: string, at: number): string | null {
  let length = 0;
  while (length < value.length && text[at + length] === value[length]) length += 1;
  if (length === value.length) return `all ${length} characters are shown`;
  const shown = value.slice(0, length);
  const broken = text[at + length] === "\ufffd" || !endsOnGraphemeBoundary(value, shown);
  return broken ? `cut inside a character after ${length} characters` : null;
}

function badShownPart(text: string, value: string): string | null {
  const probe = value.slice(0, PROBE_LENGTH);
  for (let at = text.indexOf(probe); at !== -1; at = text.indexOf(probe, at + 1)) {
    const problem = badPart(text, value, at);
    if (problem !== null) return problem;
  }
  return null;
}

function checkLength({ benign, hostile, value }: HostileInput): Hit[] {
  if (value.length <= VALUE_CAP) return [];
  const collapsed = collapseWhitespace(value).trim();
  const surfaces: [Where, string][] = [
    ["html", visibleText(hostile.html)],
    ["text", collapseWhitespace(hostile.text)],
  ];
  const hits = surfaces.flatMap(([where, text]) => {
    const evidence = badShownPart(text, collapsed);
    return evidence === null ? [] : [{ where, evidence }];
  });
  const link = firstDifference(
    "link",
    htmlSkeleton(benign.html).links,
    htmlSkeleton(hostile.html).links,
  );
  return link === null ? hits : [...hits, { where: "html", evidence: link }];
}

const CHECKS: Record<HostileRuleId, { run: (input: HostileInput) => Hit[]; message: string }> = {
  "same-skeleton": { run: checkSkeleton, message: "adds tags or changes the links of the email" },
  "no-auto-link": { run: checkAutoLink, message: "shows as text that becomes a link" },
  "no-hidden-direction": {
    run: checkHiddenDirection,
    message: "leaves hidden characters in the email",
  },
  "bounded-length": { run: checkLength, message: "is not limited in length" },
};

export function runHostileCheck(input: HostileInput): HostileRuleFinding[] {
  if (input.blockedAtInput === true) return [];
  const { field } = input;
  return HOSTILE_RULES.flatMap(({ id }) => {
    const { run, message } = CHECKS[id];
    return run(input).map((hit) => ({
      rule: id,
      field,
      ...hit,
      message: `The value of ${field} ${message}`,
    }));
  });
}
