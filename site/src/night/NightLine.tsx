// The night on a time axis: one lane for each work item.
import { Fragment } from "react";
import type { Band } from "./axis.ts";
import { LaneRow } from "./LaneRow.tsx";
import { Legend } from "./Marks.tsx";
import { Backdrop, Cuts } from "./Overlay.tsx";
import type { Choice } from "./Run.tsx";
import { JUDGED_ONLY, type Timeline } from "./timeline.ts";
import "./NightLine.css";

/** More lanes than this scroll inside the block. */
const MAX_LANES_IN_VIEW = 24;

export type LineProps = { timeline: Timeline; choose: (choice: Choice) => void };

/** Sits at its time, and stays inside the line at both ends. */
const at = (x: number) => ({ left: `${x}%`, transform: `translateX(-${x}%)` });

function Head({ timeline, choose }: LineProps) {
  return (
    <div className="NightLine-head">
      {timeline.cuts.map((cut) => (
        <div key={cut.line} className="NightLine-row">
          <button
            type="button"
            className="NightLine-cut"
            style={at(cut.x)}
            onClick={() => choose({ type: "restart", line: cut.line })}
          >
            {cut.label}
          </button>
        </div>
      ))}
      <div className="NightLine-row NightLine-hours">
        {timeline.hours.map((hour) => (
          <span key={hour.x} style={at(hour.x)}>
            {hour.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The names of the squeezed bands, right under them in two rows at most. */
function BandNames({ gaps }: { gaps: Band[] }) {
  const unplaced = gaps.filter(({ row }) => row === null);
  return (
    <div>
      {[0, 1].map((row) => (
        <p key={row} className="NightLine-row NightLine-quiet">
          {gaps
            .filter((gap) => gap.row === row)
            .map((gap) => (
              <span key={gap.ts} style={{ left: `${gap.left}%` }} title={gap.label}>
                {gap.text}
              </span>
            ))}
        </p>
      ))}
      {unplaced.map((gap) => (
        <p key={gap.ts} className="sr-only">
          {gap.label}
        </p>
      ))}
    </div>
  );
}

export function NightLine({ timeline, choose }: LineProps) {
  const tall = timeline.lanes.length > MAX_LANES_IN_VIEW;
  const firstJudged = timeline.lanes.find(({ tried }) => !tried);
  return (
    <section className="NightLine-section" aria-label="The night line">
      <div className={tall ? "NightLine NightLine-tall" : "NightLine"}>
        <Head timeline={timeline} choose={choose} />
        <div className="NightLine-body">
          <Backdrop timeline={timeline} />
          <ul className="NightLine-lanes">
            {timeline.lanes.map((lane) => (
              <Fragment key={lane.item.id}>
                {lane === firstJudged && <li className="NightLine-judged">{JUDGED_ONLY}</li>}
                <LaneRow lane={lane} open={() => choose({ type: "item", id: lane.item.id })} />
              </Fragment>
            ))}
          </ul>
          <Cuts timeline={timeline} />
        </div>
        <BandNames gaps={timeline.gaps} />
      </div>
      <Legend />
    </section>
  );
}
