// Finds messages in a gettext catalogue whose single quotes make a placeholder print literally.

export type CatalogueHit = { msgid: string; references: string[]; line: number };

const PLACEHOLDER = /\{\w+\}/;
const ESCAPES: Record<string, string> = { '\\"': '"', "\\\\": "\\", "\\n": "\n" };

/** The text of the quoted string on a .po line. */
function quoted(line: string): string {
  const inner = line.slice(line.indexOf('"') + 1, line.lastIndexOf('"'));
  return inner.replace(/\\["\\n]/g, (escape) => ESCAPES[escape] ?? escape);
}

/** The quoted section that starts just after an opening quote, as ICU reads it. */
function quotedSection(message: string, from: number): { text: string; end: number } {
  let text = "";
  let at = from;
  while (at < message.length) {
    if (message[at] !== "'") {
      text += message[at];
      at += 1;
    } else if (message[at + 1] === "'") {
      text += "'";
      at += 2;
    } else {
      return { text, end: at + 1 };
    }
  }
  // An unclosed section runs to the end of the message.
  return { text, end: at };
}

function printsPlaceholder(message: string): boolean {
  let at = message.indexOf("'");
  while (at !== -1) {
    const next = message[at + 1];
    let end = next === "'" ? at + 2 : at + 1;
    if (next === "{" || next === "}") {
      const section = quotedSection(message, at + 1);
      if (PLACEHOLDER.test(section.text)) return true;
      end = section.end;
    }
    at = message.indexOf("'", end);
  }
  return false;
}

export function scanCatalogue(poText: string): CatalogueHit[] {
  const hits: CatalogueHit[] = [];
  let references: string[] = [];
  let entry: CatalogueHit | null = null;

  const finishEntry = (): void => {
    if (entry && printsPlaceholder(entry.msgid)) hits.push(entry);
    entry = null;
  };

  poText.split(/\r?\n/).forEach((line, index) => {
    if (entry && line.startsWith('"')) {
      entry.msgid += quoted(line);
      return;
    }
    finishEntry();
    if (line.startsWith("#:")) {
      const reference = line.slice(2).trim();
      if (reference !== "") references.push(reference);
    } else if (line.startsWith("msgid ")) {
      entry = { msgid: quoted(line), references, line: index + 1 };
      references = [];
    } else if (line.trim() === "" || line.startsWith("#~")) {
      // References never carry over to a later or an obsolete entry.
      references = [];
    }
  });
  finishEntry();
  return hits;
}
