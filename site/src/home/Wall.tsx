import { useMemo, useState } from "react";
import type { RenderCheck } from "../lib/render-check.ts";
import { ChoiceGroup } from "./ChoiceGroup.tsx";
import { EmailDialog } from "./EmailDialog.tsx";
import { formatCount } from "./labels.ts";
import { groupsFor, stepThrough, type SortBy } from "./wall-groups.ts";
import { WallCanvas } from "./WallCanvas.tsx";
import { WallPicker } from "./WallPicker.tsx";
import "./Wall.css";

const SORTS = [
  { value: "email", label: "Email" },
  { value: "customer", label: "Customer" },
  { value: "result", label: "Result" },
];

export function Wall({ data }: { data: RenderCheck }) {
  const [sort, setSort] = useState<SortBy>("email");
  const [open, setOpen] = useState<number | null>(null);
  const groups = useMemo(() => groupsFor(data, sort), [data, sort]);
  const { totals, cases, customers, langs } = data;
  const step = (by: number): void => setOpen((at) => (at === null ? at : stepThrough(groups, at, by)));
  return (
    <section className="home-section wall">
      <h2>
        {formatCount(totals.emails)} emails, {formatCount(totals.broken)} came out wrong
      </h2>
      <p>
        Each mark is one email: {formatCount(cases.length)} emails, {formatCount(customers.length)} customers,{" "}
        {formatCount(langs.length)} languages. Pick one to read it.
      </p>
      <WallPicker data={data} onRead={setOpen} />
      <ChoiceGroup label="Sort by" options={SORTS} value={sort} onChange={(next) => setSort(next as SortBy)} />
      <WallCanvas data={data} groups={groups} sort={sort} onPick={setOpen} />
      <EmailDialog data={data} at={open} onStep={step} onClose={() => setOpen(null)} />
    </section>
  );
}
