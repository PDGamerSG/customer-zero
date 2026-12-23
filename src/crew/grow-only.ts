const BANNED = [
  ".skip(",
  ".only(",
  ".todo(",
  "vi.mock(",
  "/*",
  "*/",
  "process.exit",
  "skipIf",
  "runIf",
  "doMock",
  "if (false",
  "if(false",
  "expect =",
  "expect=",
];
/** A space before the bracket calls the same thing. */
const SPACED_CALL = /\.(skip|only|todo)\s+\(/g;
const SHRUNK = "the proving test may only grow: a line of the first version is gone or changed; put it back";

function linesOf(text: string): string[] {
  return text.split("\n").map((line) => line.trimEnd());
}

/** The lines of `grown` beyond those of `first`, or null when one of `first` is gone or moved. */
function addedLines(first: string[], grown: string[]): string[] | null {
  const added: string[] = [];
  let next = 0;
  for (const line of grown) {
    if (line === first[next]) next += 1;
    else added.push(line);
  }
  return next === first.length ? added : null;
}

/** Why `grown` is not `first` with lines added, or null when it is. */
export function growthProblem(first: string, grown: string): string | null {
  const added = addedLines(linesOf(first), linesOf(grown));
  if (added === null) return SHRUNK;
  const lines = added.map((line) => line.replaceAll(SPACED_CALL, ".$1("));
  const word = BANNED.find((banned) => lines.some((line) => line.includes(banned)));
  return word ? `the proving test may not use ${word}: take out the added line that holds it` : null;
}
