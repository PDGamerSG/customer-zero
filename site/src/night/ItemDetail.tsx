import { formatClock, formatMoney } from "../lib/format.ts";
import type { NightVerdict } from "../lib/night-log.ts";
import { Envelope } from "./Envelope.tsx";
import type { ItemView } from "./story.ts";
import { NOT_RECORDED, plainName, PRIVATE_TEXT } from "./words.ts";
import "./ItemDetail.css";

function Ruling({ verdict }: { verdict: NightVerdict | null }) {
  if (!verdict) return <p>{NOT_RECORDED}</p>;
  const file = verdict.file || "file not recorded";
  const line = verdict.line > 0 ? `line ${verdict.line}` : "line not recorded";
  return (
    <>
      <p>{verdict.verdict ? plainName(verdict.verdict) : NOT_RECORDED}</p>
      <p>
        {file}, {line}
      </p>
      <p>{verdict.reason || NOT_RECORDED}</p>
    </>
  );
}

function Texts({ item }: { item: ItemView }) {
  if (item.isPrivate) return <p>{PRIVATE_TEXT}</p>;
  return (
    <>
      <Envelope name="Before" text={item.before ?? NOT_RECORDED} />
      <Envelope name="After" text={item.after ?? NOT_RECORDED} />
      <section>
        <h3>The Judge's ruling</h3>
        <Ruling verdict={item.verdict} />
      </section>
      <p>
        {item.prUrl ? <a href={item.prUrl}>Pull request</a> : `Pull request ${NOT_RECORDED}`}
      </p>
    </>
  );
}

export function ItemDetail({ item }: { item: ItemView }) {
  return (
    <div className="ItemDetail">
      <Texts item={item} />
      <p>Cost: {formatMoney(item.costUsd)}</p>
      <section>
        <h3>Every event</h3>
        <ol className="ItemDetail-events">
          {item.events.map((event) => (
            <li key={event.line}>
              <p>
                {formatClock(event.ts)}, {event.label}, line {event.line}
              </p>
              {event.detail && <p className="ItemDetail-note">{event.detail}</p>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
