import { useState, type ReactNode } from "react";
import type { RenderCheck } from "../lib/render-check.ts";
import { ChoiceGroup } from "./ChoiceGroup.tsx";
import { findEmail, heroCustomers, REJECTION, VERIFICATION } from "./emails.ts";
import { customerLabel } from "./labels.ts";
import { LetterWindow } from "./LetterWindow.tsx";
import "./Hero.css";

const EMAILS = [
  { value: VERIFICATION, label: "Verification code" },
  { value: REJECTION, label: "Rejection notice" },
];

function Folds() {
  return (
    <svg className="hero-folds" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 100 L50 50 L100 100" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Letters({ data, children }: { data: RenderCheck; children: ReactNode }) {
  const [caseId, setCaseId] = useState(VERIFICATION);
  const customers = heroCustomers(data);
  const [chosen, setChosen] = useState<string | null>(null);
  const customerId = chosen ?? customers[0]?.id ?? "";
  const options = customers.map((customer) => ({ value: customer.id, label: customerLabel(customer) }));
  return (
    <>
      <LetterWindow
        id={`${caseId} ${customerId}`}
        email={findEmail(data, caseId, customerId)}
        others={customers.map(({ id }) => findEmail(data, caseId, id))}
      />
      <div className="hero-side">
        <div className="hero-controls">
          <ChoiceGroup label="Email" options={EMAILS} value={caseId} onChange={setCaseId} />
          <ChoiceGroup label="Send it to" options={options} value={customerId} onChange={setChosen} />
        </div>
        {children}
      </div>
    </>
  );
}

export function Hero({ data, failed }: { data: RenderCheck | null; failed: boolean }) {
  const note = <p className="hero-note">Rendered from documenso, an open-source signing app. Nothing was sent.</p>;
  return (
    <section className="hero tint">
      <Folds />
      <div className="hero-inner">
        <h1 className="hero-title">Read your app&apos;s emails before your customers do.</h1>
        {data && <Letters data={data}>{note}</Letters>}
        {failed && (
          <p className="hero-note" role="alert">
            The emails could not be loaded. Reload the page to try again.
          </p>
        )}
        {!data && note}
      </div>
    </section>
  );
}
