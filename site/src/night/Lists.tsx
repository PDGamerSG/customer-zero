import type { ReactNode } from "react";
import { ItemName } from "./ItemName.tsx";
import { LongText } from "./LongText.tsx";
import type { ItemView, NeedView, Problem } from "./story.ts";
import { needCount, NOT_RECORDED, PRIVATE_TEXT } from "./words.ts";

function List({ rows }: { rows: { key: string | number; body: ReactNode }[] }) {
  if (rows.length === 0) return <p>None.</p>;
  return (
    <ul className="Sections-list">
      {rows.map(({ key, body }) => (
        <li key={key}>{body}</li>
      ))}
    </ul>
  );
}

export function NeedsYou({ needs }: { needs: NeedView[] }) {
  const rows = needs.map(({ key, count, customer, reason, names, isPrivate, inApp }) => ({
    key,
    body: (
      <>
        <LongText text={reason} />
        <p>{needCount(count, inApp)}</p>
        {!isPrivate && (
          <p>
            <span className="Sections-name">{names.join("; ")}</span>
            <span className="Sections-customer">{customer}</span>
          </p>
        )}
      </>
    ),
  }));
  return <List rows={rows} />;
}

export function Wrong({ problems }: { problems: Problem[] }) {
  const rows = problems.map(({ line, what, name, customer, detail }) => ({
    key: line,
    body: (
      <>
        <p className="Sections-name">
          <ItemName name={name ? `${what}: ${name}` : what} customer={customer} />
        </p>
        {detail && <LongText text={detail} />}
        <p className="Sections-line">Line {line}</p>
      </>
    ),
  }));
  return <List rows={rows} />;
}

function FixedItem({ item }: { item: ItemView }) {
  if (item.isPrivate) return <p>{PRIVATE_TEXT}</p>;
  return (
    <>
      <p>Before: {item.before ?? NOT_RECORDED}</p>
      <p>After: {item.after ?? NOT_RECORDED}</p>
      <p>{item.prUrl ? <a href={item.prUrl}>Pull request</a> : `Pull request ${NOT_RECORDED}`}</p>
    </>
  );
}

export function Fixed({ items }: { items: ItemView[] }) {
  const merged = items.filter(({ outcome }) => outcome === "merged");
  const rows = merged.map((item) => ({
    key: item.id,
    body: (
      <>
        <p className="Sections-name">
          <ItemName name={item.name} customer={item.customer} />
        </p>
        <FixedItem item={item} />
      </>
    ),
  }));
  return <List rows={rows} />;
}
