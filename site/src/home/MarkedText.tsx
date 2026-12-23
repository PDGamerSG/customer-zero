import type { CheckedFinding } from "../lib/render-check.ts";
import { splitMarks, type Segment } from "./marks.ts";
import "./MarkedText.css";

type Props = { text: string; findings: CheckedFinding[]; variant: "box" | "underline" };

function Part({ segment }: { segment: Segment }) {
  if (segment.kind === "text") return segment.text;
  if (segment.kind === "mark") return <mark className="markedtext-mark">{segment.text}</mark>;
  return (
    <span className="markedtext-slot">
      <span className="sr-only">(nothing here)</span>
    </span>
  );
}

/** A line with each broken place marked on the line itself. */
export function MarkedText({ text, findings, variant }: Props) {
  return (
    <span className={`markedtext markedtext-${variant}`}>
      {splitMarks(text, findings).map((segment, at) => (
        // The pieces of one line never reorder.
        <Part key={at} segment={segment} />
      ))}
    </span>
  );
}
