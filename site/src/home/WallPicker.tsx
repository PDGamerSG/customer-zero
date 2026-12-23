import { useState } from "react";
import type { RenderCheck } from "../lib/render-check.ts";
import { customerLabel, emailName, languageLabel } from "./labels.ts";
import { PickSelect } from "./PickSelect.tsx";
import "./WallPicker.css";

type Props = { data: RenderCheck; onRead: (at: number) => void };

/** The way to any email without a pointer. */
export function WallPicker({ data, onRead }: Props) {
  const [c, setCase] = useState(0);
  const [u, setCustomer] = useState(0);
  const [l, setLang] = useState(0);
  const at = data.emails.findIndex((email) => email.c === c && email.u === u && email.l === l);
  return (
    <div className="wallpicker">
      <PickSelect label="Email" names={data.cases.map(emailName)} value={c} onChange={setCase} />
      <PickSelect
        label="Customer"
        names={data.customers.map((customer) => customerLabel(customer))}
        value={u}
        onChange={setCustomer}
      />
      <PickSelect label="Language" names={data.langs.map(languageLabel)} value={l} onChange={setLang} />
      <button type="button" className="wall-button" disabled={at === -1} onClick={() => onRead(at)}>
        Read this email
      </button>
    </div>
  );
}
