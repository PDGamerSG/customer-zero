import type { CheckedEmail } from "../lib/render-check.ts";
import { bodyLines } from "./emails.ts";
import { MarkedText } from "./MarkedText.tsx";
import "./LetterSheet.css";

const BODY_LINES = 3;

/** The preview line, then the start of the body. */
export function LetterSheet({ email }: { email: CheckedEmail }) {
  return (
    <div className="lettersheet">
      <p className="lettersheet-title">
        <MarkedText text={email.title} findings={email.findings} variant="box" />
      </p>
      {bodyLines(email)
        .slice(0, BODY_LINES)
        .map((line, at) => (
          <p key={at}>
            <MarkedText text={line} findings={email.findings} variant="box" />
          </p>
        ))}
    </div>
  );
}
