import type { ReactNode } from "react";
import { parkedReason, type ItemView, type Problem } from "./story.ts";
import { NOT_RECORDED, PRIVATE_TEXT } from "./words.ts";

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

export function NeedsYou({ items }: { items: ItemView[] }) {
  const parked = items.filter(({ outcome }) => outcome === "parked");
  const rows = parked.map((item) => ({
    key: item.id,
    body: (
      <>
        <p className="Sections-name">{item.name}</p>
        <p>{item.isPrivate ? PRIVATE_TEXT : (parkedReason(item) ?? NOT_RECORDED)}</p>
      </>
    ),
  }));
  return <List rows={rows} />;
}

export function Wrong({ problems }: { problems: Problem[] }) {
  const rows = problems.map(({ line, what, name, detail }) => ({
    key: line,
    body: (
      <>
        <p className="Sections-name">{name ? `${what}: ${name}` : what}</p>
        {detail && <p>{detail}</p>}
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
        <p className="Sections-name">{item.name}</p>
        <FixedItem item={item} />
      </>
    ),
  }));
  return <List rows={rows} />;
}
