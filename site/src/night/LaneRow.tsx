// One item's lane: a button with its bar, and over it the marks with their words.
import { Tooltip } from "@base-ui/react/tooltip";
import { formatClock } from "../lib/format.ts";
import { ItemName } from "./ItemName.tsx";
import { MarkShapeAt } from "./Marks.tsx";
import { groupMarks, type Lane, type MarkGroup } from "./timeline.ts";
import "./LaneRow.css";

const percent = (x: number): string => `${x}%`;

function MarkTip({ group, open }: { group: MarkGroup; open: () => void }) {
  const words = group.words.join(". ");
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        className="LaneRow-mark"
        style={{ left: percent(group.x) }}
        aria-label={words}
        delay={100}
        closeOnClick={false}
        onClick={open}
      />
      <Tooltip.Portal>
        <Tooltip.Positioner className="LaneRow-positioner" sideOffset={6}>
          <Tooltip.Popup className="LaneRow-tip">
            {group.words.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function LaneRow({ lane, open }: { lane: Lane; open: () => void }) {
  const { item, from, to, marks } = lane;
  return (
    <li className="LaneRow">
      <button type="button" className="LaneRow-lane" onClick={open}>
        <ItemName name={item.name} customer={item.customer} />
        <span className="sr-only">
          , {formatClock(lane.fromTs)} to {formatClock(lane.toTs)}
        </span>
        <svg className="LaneRow-track" aria-hidden="true">
          <rect className="LaneRow-bar" x={percent(from)} y="50%" width={percent(to - from)} height="6" />
          {marks.map((mark) => (
            <MarkShapeAt key={mark.line} shape={mark.shape} x={percent(mark.x)} />
          ))}
        </svg>
      </button>
      <div className="LaneRow-marks">
        {groupMarks(marks).map((group) => (
          <MarkTip key={group.line} group={group} open={open} />
        ))}
      </div>
    </li>
  );
}
