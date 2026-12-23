// The night line on a narrow screen: a list in time order.
import { formatClock } from "../lib/format.ts";
import { ItemName } from "./ItemName.tsx";
import type { LineProps } from "./NightLine.tsx";
import { JUDGED_ONLY, listRows, type ListRow } from "./timeline.ts";
import "./NightList.css";

function Row({ row, choose }: { row: ListRow; choose: LineProps["choose"] }) {
  if (row.type === "judged") return <li>{JUDGED_ONLY}</li>;
  if (row.type === "gap") {
    return (
      <li className="NightList-gap">
        {row.gap.label}, from {formatClock(row.ts)}
      </li>
    );
  }
  if (row.type === "cut") {
    const { label, line } = row.cut;
    return (
      <li>
        <button type="button" className="NightList-cut" onClick={() => choose({ type: "restart", line })}>
          {label}
        </button>
      </li>
    );
  }
  const { item, fromTs, toTs } = row.lane;
  return (
    <li>
      <button type="button" className="NightList-item" onClick={() => choose({ type: "item", id: item.id })}>
        <ItemName name={item.name} customer={item.customer} />
        <span className="NightList-times">
          {formatClock(fromTs)} to {formatClock(toTs)}
        </span>
      </button>
    </li>
  );
}

const keyOf = (row: ListRow): string => {
  if (row.type === "lane") return `lane ${row.lane.item.id}`;
  if (row.type === "judged") return "judged";
  return row.type === "cut" ? `cut ${row.cut.line}` : `gap ${row.ts}`;
};

export function NightList({ timeline, choose }: LineProps) {
  return (
    <section aria-label="The night line">
      <ol className="NightList">
        {listRows(timeline).map((row) => (
          <Row key={keyOf(row)} row={row} choose={choose} />
        ))}
      </ol>
    </section>
  );
}
