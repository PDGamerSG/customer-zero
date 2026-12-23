import { useState } from "react";
import type { CheckedEmail } from "../lib/render-check.ts";
import { dropLetter, pushLetter, type Letter } from "./letter-stack.ts";
import { LetterSheet } from "./LetterSheet.tsx";
import "./LetterWindow.css";

type Props = {
  id: string;
  email: CheckedEmail | undefined;
  /** Every letter that could show, so the window keeps one height. */
  others: (CheckedEmail | undefined)[];
};

function Verdict({ broken }: { broken: boolean }) {
  return broken ? (
    <p className="letterwindow-stamp">Return to sender</p>
  ) : (
    <p className="letterwindow-whole">Came through whole.</p>
  );
}

export function LetterWindow({ id, email, others }: Props) {
  const [stack, setStack] = useState<Letter<CheckedEmail>[]>(() =>
    email ? pushLetter([], id, email) : [],
  );
  if (email && stack.at(-1)?.id !== id) setStack(pushLetter(stack, id, email));
  if (!email) return null;
  return (
    <div className="letterwindow" aria-live="polite">
      <div className="letterwindow-cut">
        {others.map(
          (other, at) =>
            other && (
              <div key={`size-${at}`} className="letterwindow-sizer">
                <LetterSheet email={other} />
              </div>
            ),
        )}
        {stack.map((letter) => {
          const leaving = letter !== stack.at(-1);
          return (
            <div
              key={letter.key}
              className={leaving ? "letterwindow-letter is-leaving" : "letterwindow-letter"}
              aria-hidden={leaving}
              onTransitionEnd={() => setStack((now) => dropLetter(now, letter.key))}
            >
              <LetterSheet email={letter.content} />
            </div>
          );
        })}
      </div>
      <Verdict broken={email.findings.length > 0} />
    </div>
  );
}
