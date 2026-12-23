import type { RenderCheck } from "../lib/render-check.ts";
import { CrewAfter, CrewSummary } from "./CrewResult.tsx";
import { getsRows } from "./gets-rows.ts";
import { REJECTION } from "./emails.ts";
import { MarkedText } from "./MarkedText.tsx";
import { fixFor, refusedFix } from "./night-fixes.ts";
import { useCrewNight } from "./useCrewNight.ts";
import "./Gets.css";

export function Gets({ data }: { data: RenderCheck }) {
  const night = useCrewNight();
  return (
    <section className="home-section gets">
      <h2>Three ways an email comes out wrong</h2>
      {getsRows(data).map((row) => {
        const fix = night && fixFor(night.items, row.caseId);
        return (
          <div key={row.line} className="gets-row">
            <p className="gets-line">
              <MarkedText text={row.line} findings={row.findings} variant="underline" />
            </p>
            <p className="gets-text">{row.text}</p>
            {fix && <CrewAfter fix={fix} />}
            {row.caseId === REJECTION && night && refusedFix(night.items, row.caseId) && (
              <p className="gets-text">
                The crew tried to fix this one. Its own check refused the fix, so it waits for a person.
              </p>
            )}
          </div>
        );
      })}
      <p className="gets-closing">
        Hindi, Tamil, emoji and 60-letter names came through whole in this app. Empty values are the problem.
      </p>
      {night && <CrewSummary night={night} />}
    </section>
  );
}
