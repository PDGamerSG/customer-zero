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

type Token = { text: string; end: number };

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
  if (html.startsWith("<!--", start)) return { text: "", end: commentEnd(html, start) };
  const pattern = /<(\/?)([a-zA-Z][^\s/>]*|[!?])/y;
  pattern.lastIndex = start;
  const tag = pattern.exec(html);
  if (!tag) return { text: "<", end: start + 1 };
  const [, slash, rawName = ""] = tag;
  const name = rawName.toLowerCase();
  const end = tagEnd(html, pattern.lastIndex);
  if (!slash && HIDDEN_TAGS.has(name)) return { text: " ", end: hiddenEnd(html, end, name) };
  return { text: BLOCK_TAGS.has(name) ? " " : "", end };
}

/** The text a mail app can show: title, preview line, then body, in document order. */
export function visibleText(html: string): string {
  const parts: string[] = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    const textEnd = open === -1 ? html.length : open;
    parts.push(html.slice(at, textEnd));
    if (open === -1) break;
    const token = readMarkup(html, open);
    parts.push(token.text === "<" ? "&lt;" : token.text);
    at = token.end;
  }
  return collapseWhitespace(decodeEntities(parts.join(""))).trim();
}
