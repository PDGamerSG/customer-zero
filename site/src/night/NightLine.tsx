// The night on a time axis: one lane for each work item.
import { formatClock } from "../lib/format.ts";
import { Legend, MarkShapeAt } from "./Marks.tsx";
import type { Choice } from "./Run.tsx";
import type { Gap, Lane, Timeline } from "./timeline.ts";
import "./NightLine.css";

/** More lanes than this scroll inside the block. */
const MAX_LANES_IN_VIEW = 24;

export type LineProps = { timeline: Timeline; choose: (choice: Choice) => void };

const percent = (x: number): string => `${x}%`;

/** Sits at its time, and stays inside the line at both ends. */
const at = (x: number) => ({ left: percent(x), transform: `translateX(-${x}%)` });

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

function Overlay({ timeline }: { timeline: Timeline }) {
  return (
    <svg className="NightLine-overlay" aria-hidden="true">
      <defs>
        <pattern id="NightLine-hatch" width="8" height="8" patternUnits="userSpaceOnUse">
          <path className="NightLine-hatch" d="M-2 2L2-2M0 8L8 0M6 10L10 6" />
        </pattern>
      </defs>
      {timeline.gaps.map((gap) => (
        <rect
          key={gap.ts}
          x={percent(gap.x)}
          width={percent(gap.width)}
          height="100%"
          fill="url(#NightLine-hatch)"
        />
      ))}
      {timeline.hours.map((hour) => (
        <line key={hour.x} className="NightLine-grid" x1={percent(hour.x)} x2={percent(hour.x)} y2="100%" />
      ))}
      {timeline.cuts.map((cut) => (
        <svg key={cut.line} x={percent(cut.x)} overflow="visible">
          <rect className="NightLine-gap" x="-4" width="8" height="100%" />
          <line className="NightLine-edge" x1="-4" x2="-4" y2="100%" />
          <line className="NightLine-edge" x1="4" x2="4" y2="100%" />
        </svg>
      ))}
    </svg>
  );
}

function LaneRow({ lane, choose }: { lane: Lane; choose: LineProps["choose"] }) {
  const { item, from, to, marks } = lane;
  return (
    <li>
      <button type="button" className="NightLine-lane" onClick={() => choose({ type: "item", id: item.id })}>
        <span>{item.name}</span>
        <span className="sr-only">
          , {formatClock(lane.fromTs)} to {formatClock(lane.toTs)}
        </span>
        <svg className="NightLine-track" aria-hidden="true">
          <rect className="NightLine-bar" x={percent(from)} y="19" width={percent(to - from)} height="6" />
          {marks.map((mark) => (
            <MarkShapeAt key={mark.line} shape={mark.shape} x={percent(mark.x)} />
          ))}
        </svg>
      </button>
    </li>
  );
}

function QuietNames({ gaps }: { gaps: Gap[] }) {
  return (
    <div>
      {gaps.map((gap) => (
        <p key={gap.ts} className="NightLine-row NightLine-quiet">
          <span style={at(gap.x)}>{gap.label}</span>
        </p>
      ))}
    </div>
  );
}

export function NightLine({ timeline, choose }: LineProps) {
  const tall = timeline.lanes.length > MAX_LANES_IN_VIEW;
  return (
    <section aria-label="The night line">
      <div className={tall ? "NightLine NightLine-tall" : "NightLine"}>
        <Head timeline={timeline} choose={choose} />
        <div className="NightLine-body">
          <ul className="NightLine-lanes">
            {timeline.lanes.map((lane) => (
              <LaneRow key={lane.item.id} lane={lane} choose={choose} />
            ))}
          </ul>
          <Overlay timeline={timeline} />
        </div>
        <QuietNames gaps={timeline.gaps} />
      </div>
      <Legend />
    </section>
  );
}
