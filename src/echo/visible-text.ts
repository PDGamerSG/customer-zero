import { collapseWhitespace } from "./window.ts";

const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", "\u00a0"],
  ["copy", "©"],
  ["reg", "®"],
  ["trade", "™"],
  ["middot", "·"],
  ["bull", "•"],
  ["ndash", "–"],
  ["mdash", "—"],
  ["hellip", "…"],
  ["lsquo", "‘"],
  ["rsquo", "’"],
  ["ldquo", "“"],
  ["rdquo", "”"],
  ["zwnj", "\u200c"],
  ["zwj", "\u200d"],
]);

/** Tags that start a new line or box, so the words around them do not join. */
const BLOCK_TAGS = new Set(
  ("address article aside blockquote body br center div footer h1 h2 h3 h4 h5 h6 head header " +
    "hr html li main nav ol p pre section table tbody td tfoot th thead title tr ul").split(" "),
);
const HIDDEN_TAGS = new Set(["script", "style"]);

export type Tag = { name: string; closing: boolean; attributes: string };

/** A run of plain text or one piece of markup: its source and the text it shows. */
export type Segment = { source: string; text: string; tag: Tag | null };

type Token = { text: string; end: number; tag: Tag | null };

function decodeEntity(match: string, body: string): string {
  if (!body.startsWith("#")) return NAMED_ENTITIES.get(body) ?? match;
  const isHex = body[1] === "x" || body[1] === "X";
  const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
}

function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][\da-fA-F]{1,8}|#\d{1,8}|[a-zA-Z][a-zA-Z\d]{1,31});/g, decodeEntity);
}

/** Index just past the ">" that closes a tag, skipping quoted attribute values. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from; i < html.length; i += 1) {
    const char = html.charAt(i);
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return i + 1;
    }
  }
  return html.length;
}

function hiddenEnd(html: string, from: number, name: string): number {
  const closing = new RegExp(`</${name}`, "gi");
  closing.lastIndex = from;
  const found = closing.exec(html);
  return found ? tagEnd(html, found.index) : html.length;
}

function commentEnd(html: string, from: number): number {
  const close = html.indexOf("-->", from + 4);
  return close === -1 ? html.length : close + 3;
}

/** Reads the markup that starts at a "<". */
function readMarkup(html: string, start: number): Token {
  if (html.startsWith("<!--", start)) return { text: "", end: commentEnd(html, start), tag: null };
  const pattern = /<(\/?)([a-zA-Z][^\s/>]*|[!?])/y;
  pattern.lastIndex = start;
  const tag = pattern.exec(html);
  if (!tag) return { text: "&lt;", end: start + 1, tag: null };
  const [, slash, rawName = ""] = tag;
  const name = rawName.toLowerCase();
  const end = tagEnd(html, pattern.lastIndex);
  const attributes = html.slice(pattern.lastIndex, end);
  const read = { name, closing: slash === "/", attributes };
  if (!slash && HIDDEN_TAGS.has(name)) {
    return { text: " ", end: hiddenEnd(html, end, name), tag: read };
  }
  return { text: BLOCK_TAGS.has(name) ? " " : "", end, tag: read };
}

export function* scanHtml(html: string): Generator<Segment> {
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    const textEnd = open === -1 ? html.length : open;
    const plain = html.slice(at, textEnd);
    yield { source: plain, text: plain, tag: null };
    if (open === -1) return;
    const { text, end, tag } = readMarkup(html, open);
    yield { source: html.slice(open, end), text, tag };
    at = end;
  }
}

function shownText(parts: string[]): string {
  return collapseWhitespace(decodeEntities(parts.join(""))).trim();
}

/** The text a mail app can show: title, preview line, then body, in document order. */
export function visibleText(html: string): string {
  return shownText(Array.from(scanHtml(html), ({ text }) => text));
}

/** The same text, one entry for each block: a block tag or a hidden element ends a line. */
export function visibleLines(html: string): string[] {
  let parts: string[] = [];
  const blocks = [parts];
  for (const { text, tag } of scanHtml(html)) {
    // Among tags, only block tags and hidden elements show a space.
    if (tag && text === " ") {
      parts = [];
      blocks.push(parts);
    } else {
      parts.push(text);
    }
  }
  return blocks.map(shownText).filter((line) => line !== "");
}
