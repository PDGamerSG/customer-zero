import { formatClock, formatMoney } from "../lib/format.ts";
import type { NightEvent, NightVerdict } from "../lib/night-log.ts";
import { Envelope } from "./Envelope.tsx";
import { LongText } from "./LongText.tsx";
import { groupByRole, handoffSentence } from "./roles.ts";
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
      <LongText text={verdict.reason || NOT_RECORDED} />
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

function Event({ event }: { event: NightEvent }) {
  const { handoff } = event;
  const what = handoff ? handoffSentence(handoff) : event.label;
  const note = handoff ? handoff.reason : event.detail;
  return (
    <li>
      <p>
        {formatClock(event.ts)}, {what}, line {event.line}
      </p>
      {note && (
        <div className="ItemDetail-note">
          <LongText text={note} />
        </div>
      )}
    </li>
  );
}

function Events({ events }: { events: NightEvent[] }) {
  return (
    <section>
      <h3>Every event</h3>
      {groupByRole(events).map((group) => (
        <div key={group.key} className="ItemDetail-role">
          {group.role && <h4>{plainName(group.role)}</h4>}
          <ol className="ItemDetail-events">
            {group.events.map((event) => (
              <Event key={event.line} event={event} />
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

export function ItemDetail({ item }: { item: ItemView }) {
  return (
    <div className="ItemDetail">
      <Texts item={item} />
      <p>Cost: {formatMoney(item.costUsd)}</p>
      <Events events={item.events} />
    </div>
  );
}
