import { Dialog } from "@base-ui/react/dialog";
import type { CheckedEmail, RenderCheck } from "../lib/render-check.ts";
import { bodyLines } from "./emails.ts";
import { customerLabel, emailName, findingSentences, languageLabel } from "./labels.ts";
import { MarkedText } from "./MarkedText.tsx";
import "./EmailDialog.css";

type Props = {
  data: RenderCheck;
  /** Index into emails, or null while closed. */
  at: number | null;
  onStep: (by: number) => void;
  onClose: () => void;
};

function Findings({ email }: { email: CheckedEmail }) {
  if (email.findings.length === 0) return <p className="emaildialog-whole">Came through whole.</p>;
  return (
    <ul className="emaildialog-findings">
      {findingSentences(email.findings).map((sentence) => (
        <li key={sentence}>{sentence}</li>
      ))}
    </ul>
  );
}

function Email({ data, email }: { data: RenderCheck; email: CheckedEmail }) {
  return (
    <>
      <Dialog.Title className="emaildialog-title">{emailName(data.cases[email.c] ?? "")}</Dialog.Title>
      <Dialog.Description className="emaildialog-who">
        {customerLabel(data.customers[email.u])}, {languageLabel(data.langs[email.l])}
      </Dialog.Description>
      <div className="emaildialog-letter" lang={data.langs[email.l]}>
        {[email.title, ...bodyLines(email)].map((line, at) => (
          <p key={at}>
            <MarkedText text={line} findings={email.findings} variant="box" />
          </p>
        ))}
      </div>
      <Findings email={email} />
    </>
  );
}

export function EmailDialog({ data, at, onStep, onClose }: Props) {
  const email = at === null ? undefined : data.emails[at];
  return (
    <Dialog.Root open={email !== undefined} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="emaildialog-backdrop" />
        <Dialog.Popup className="emaildialog" data-lenis-prevent="">
          {email && <Email data={data} email={email} />}
          <div className="emaildialog-buttons">
            <button type="button" className="wall-button" onClick={() => onStep(-1)}>
              Previous
            </button>
            <button type="button" className="wall-button" onClick={() => onStep(1)}>
              Next
            </button>
            <Dialog.Close className="wall-button emaildialog-close">Close</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
