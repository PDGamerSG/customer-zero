// The shapes on the night line. Each differs from the others without its colour.
import type { ReactNode } from "react";
import { MARK_WORDS, type MarkShape } from "./timeline.ts";
import "./Marks.css";

const CROSS = "M-7-4L-4-7 0-3 4-7 7-4 3 0 7 4 4 7 0 3-4 7-7 4-3 0Z";

const SHAPES: Record<MarkShape, ReactNode> = {
  verdict: <path className="Marks-outline" d="M0-7L7 0 0 7-7 0Z" />,
  test: <path className="Marks-outline" d="M-5-5H5V5H-5Z" />,
  fix: <path className="Marks-paper" d="M-6-6H6V6H-6Z" />,
  "fix-failed": <path className="Marks-stamp" d="M0-8L8 6H-8Z" />,
  "gate-refused": <path className="Marks-stamp" d={CROSS} />,
  "gate-passed": <circle className="Marks-clear" r="7" />,
  "gate-skipped": <circle className="Marks-outline" r="5" />,
  merged: <path className="Marks-clear" d="M0-8L2.5-2.5 8-2 4 2 5 8 0 5-5 8-4 2-8-2-2.5-2.5Z" />,
};

export function MarkShapeAt({ shape, x }: { shape: MarkShape; x: string }) {
  return (
    <svg x={x} y="50%" overflow="visible">
      {SHAPES[shape]}
    </svg>
  );
}

export function Legend() {
  return (
    <ul className="Marks-legend">
      {(Object.keys(SHAPES) as MarkShape[]).map((shape) => (
        <li key={shape}>
          <svg width="20" height="20" aria-hidden="true">
            <MarkShapeAt shape={shape} x="50%" />
          </svg>
          {MARK_WORDS[shape]}
        </li>
      ))}
      <li>A bar is the time spent on one item.</li>
      <li>A vertical cut is a restart.</li>
      <li>Hatching is more than five quiet minutes.</li>
      <li>Times are in IST.</li>
    </ul>
  );
}
