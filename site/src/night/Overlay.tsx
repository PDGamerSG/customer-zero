// What runs the full height of the line: hours, squeezed bands and restart cuts.
import type { Timeline } from "./timeline.ts";
import "./Overlay.css";

const percent = (x: number): string => `${x}%`;

/** Behind the lanes. */
export function Backdrop({ timeline }: { timeline: Timeline }) {
  return (
    <svg className="Overlay" aria-hidden="true">
      <defs>
        <pattern id="Overlay-hatch" width="8" height="8" patternUnits="userSpaceOnUse">
          <path className="Overlay-hatch" d="M-2 2L2-2M0 8L8 0M6 10L10 6" />
        </pattern>
      </defs>
      {timeline.gaps.map((gap) => (
        <rect
          key={gap.ts}
          x={percent(gap.x)}
          width={percent(gap.width)}
          height="100%"
          fill="url(#Overlay-hatch)"
        />
      ))}
      {timeline.hours.map((hour) => (
        <line key={hour.x} className="Overlay-grid" x1={percent(hour.x)} x2={percent(hour.x)} y2="100%" />
      ))}
    </svg>
  );
}

/** Over the lanes: a restart cuts through them. */
export function Cuts({ timeline }: { timeline: Timeline }) {
  return (
    <svg className="Overlay Overlay-front" aria-hidden="true">
      {timeline.cuts.map((cut) => (
        <svg key={cut.line} x={percent(cut.x)} overflow="visible">
          <rect className="Overlay-gap" x="-4" width="8" height="100%" />
          <line className="Overlay-edge" x1="-4" x2="-4" y2="100%" />
          <line className="Overlay-edge" x1="4" x2="4" y2="100%" />
        </svg>
      ))}
    </svg>
  );
}
