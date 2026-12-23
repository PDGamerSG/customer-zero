import type { CheckedEmail } from "../lib/render-check.ts";
import { bodyLines } from "./emails.ts";
import { MarkedText } from "./MarkedText.tsx";
import { isMarked } from "./marks.ts";
import "./LetterSheet.css";

const BODY_LINES = 3;
/** The body line that greets the reader, after the heading. */
const GREETING_LINE = 1;

/** The body line to set larger: the broken one, or the greeting when nothing is broken. */
function keyLine(lines: string[], { title, findings }: CheckedEmail): number {
  const broken = lines.findIndex((line) => isMarked(line, findings));
  if (broken !== -1 || isMarked(title, findings)) return broken;
  return GREETING_LINE;
}

/** The preview line, then the start of the body. */
export function LetterSheet({ email }: { email: CheckedEmail }) {
  const lines = bodyLines(email).slice(0, BODY_LINES);
  const key = keyLine(lines, email);
  return (
    <div className="lettersheet">
      <p className="lettersheet-title">
        <MarkedText text={email.title} findings={email.findings} variant="box" />
      </p>
      {lines.map((line, at) => (
        <p key={at} className={at === key ? "lettersheet-key" : undefined}>
          <MarkedText text={line} findings={email.findings} variant="box" />
        </p>
      ))}
    </div>
  );
}
