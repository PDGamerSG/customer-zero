// A small scanner for the default prop values a .tsx template declares.
// The adapter imports this file directly, so it must stay free of outside imports.

type Token = {
  kind: "word" | "string" | "punct";
  /** For a string, its unescaped value. */
  text: string;
  /** A template literal with `${...}`: not a fixed value. */
  dynamic?: boolean;
};

type Read = { token: Token | null; end: number };

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
/** Longest first, so that a lone "=" is only ever an assignment. */
const OPERATORS = ["===", "!==", "??=", "||=", "&&=", "=>", "==", "!=", "<=", ">=", "??", "+=", "-="];
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\n": "" };
const WORD = /[\p{ID_Continue}$]+/uy;

function endOfComment(source: string, at: number): number {
  const isLine = source[at + 1] === "/";
  const close = source.indexOf(isLine ? "\n" : "*/", at + 2);
  if (close === -1) return source.length;
  return isLine ? close : close + 2;
}

function escapeAt(source: string, at: number): string {
  const char = source.charAt(at + 1);
  // \u and \x escapes are kept as written.
  if (char === "u" || char === "x") return `\\${char}`;
  return ESCAPES[char] ?? char;
}

/** Index just past the "}" that ends a `${` substitution. */
function endOfSubstitution(source: string, from: number): number {
  let depth = 1;
  let at = from;
  while (at < source.length && depth > 0) {
    const { token, end } = readToken(source, at);
    if (token?.text === "{" && token.kind === "punct") depth += 1;
    if (token?.text === "}" && token.kind === "punct") depth -= 1;
    at = end;
  }
  return at;
}

/** Reads a quoted or template string; null when the quote is never closed. */
function readString(source: string, start: number): Read | null {
  const quote = source.charAt(start);
  let value = "";
  let dynamic = false;
  let at = start + 1;
  while (at < source.length) {
    const char = source.charAt(at);
    if (char === quote) return { token: { kind: "string", text: value, dynamic }, end: at + 1 };
    // An apostrophe in JSX text is not the start of a string.
    if (char === "\n" && quote !== "`") return null;
    if (char === "\\") {
      value += escapeAt(source, at);
      at += 2;
    } else if (quote === "`" && source.startsWith("${", at)) {
      dynamic = true;
      at = endOfSubstitution(source, at + 2);
    } else {
      value += char;
      at += 1;
    }
  }
  return null;
}

function readPlain(source: string, at: number): Read {
  WORD.lastIndex = at;
  const word = WORD.exec(source)?.[0];
  if (word) return { token: { kind: "word", text: word }, end: at + word.length };
  const operator = OPERATORS.find((candidate) => source.startsWith(candidate, at));
  const text = operator ?? source.charAt(at);
  return { token: { kind: "punct", text }, end: at + text.length };
}

/** Reads what starts at `at`; spaces and comments give no token. */
function readToken(source: string, at: number): Read {
  const char = source.charAt(at);
  if (char.trim() === "") return { token: null, end: at + 1 };
  if (source.startsWith("//", at) || source.startsWith("/*", at)) {
    return { token: null, end: endOfComment(source, at) };
  }
  if (char === '"' || char === "'" || char === "`") {
    return readString(source, at) ?? readPlain(source, at);
  }
  return readPlain(source, at);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const { token, end } = readToken(source, at);
    if (token) tokens.push(token);
    at = end;
  }
  return tokens;
}

function isPunct(token: Token | undefined, text: string): boolean {
  return token?.kind === "punct" && token.text === text;
}

/** How a token changes the bracket depth. */
function step(token: Token): number {
  if (token.kind !== "punct") return 0;
  if (OPENERS.has(token.text)) return 1;
  return CLOSERS.has(token.text) ? -1 : 0;
}

/** Index of the bracket that closes the one at `open`, or -1. */
function closingIndex(tokens: Token[], open: number): number {
  let depth = 0;
  for (let at = open; at < tokens.length; at += 1) {
    depth += step(tokens[at] as Token);
    if (depth === 0) return at;
  }
  return -1;
}

/** Whether "=>" follows a parameter list, directly or after a return type. */
function hasArrow(tokens: Token[], afterList: number): boolean {
  if (isPunct(tokens[afterList], "=>")) return true;
  if (!isPunct(tokens[afterList], ":")) return false;
  let depth = 0;
  for (let at = afterList + 1; at < tokens.length && depth >= 0; at += 1) {
    const token = tokens[at] as Token;
    if (depth === 0 && isPunct(token, "=>")) return true;
    if (depth === 0 && isPunct(token, ";")) return false;
    depth += step(token);
  }
  return false;
}

/** The "(" of `function name(`, or -1. */
function functionList(tokens: Token[], at: number): number {
  if (tokens[at]?.text !== "function" || tokens[at]?.kind !== "word") return -1;
  return tokens.findIndex((token, index) => index > at && isPunct(token, "("));
}

/** The "(" of `= (` or `= async (` that starts an arrow function, or -1. */
function arrowList(tokens: Token[], at: number): number {
  if (!isPunct(tokens[at], "=")) return -1;
  const open = tokens[at + 1]?.text === "async" ? at + 2 : at + 1;
  if (!isPunct(tokens[open], "(")) return -1;
  const close = closingIndex(tokens, open);
  return close !== -1 && hasArrow(tokens, close + 1) ? open : -1;
}

/** The "{" of a destructured first parameter that starts at this token, or -1. */
function patternStart(tokens: Token[], at: number): number {
  const named = functionList(tokens, at);
  const open = named === -1 ? arrowList(tokens, at) : named;
  return open !== -1 && isPunct(tokens[open + 1], "{") ? open + 1 : -1;
}

/** Whether a default value is over, so the string was the whole of it. */
function endsDefault(token: Token | undefined): boolean {
  return isPunct(token, ",") || isPunct(token, "}") || token?.text === "as" || token?.text === "satisfies";
}

function patternDefaults(tokens: Token[], open: number): string[] {
  const found: string[] = [];
  const close = closingIndex(tokens, open);
  let depth = 0;
  for (let at = open; at < close; at += 1) {
    const token = tokens[at] as Token;
    depth += step(token);
    const value = tokens[at + 1];
    if (depth !== 1 || !isPunct(token, "=") || value?.kind !== "string") continue;
    if (!value.dynamic && endsDefault(tokens[at + 2])) found.push(value.text);
  }
  return found;
}

export function extractSampleDefaults(source: string): string[] {
  const tokens = tokenize(source);
  const found = [...tokens.keys()].flatMap((at) => {
    const open = patternStart(tokens, at);
    return open === -1 ? [] : patternDefaults(tokens, open);
  });
  return [...new Set(found)];
}
