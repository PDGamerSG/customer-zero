import type { RenderCheck } from "../lib/render-check.ts";
import { getsRows } from "./gets-rows.ts";
import { MarkedText } from "./MarkedText.tsx";
import "./Gets.css";

export function Gets({ data }: { data: RenderCheck }) {
  return (
    <section className="home-section gets">
      <h2>Three ways an email comes out wrong</h2>
      {getsRows(data).map((row) => (
        <div key={row.line} className="gets-row">
          <p className="gets-line">
            <MarkedText text={row.line} findings={row.findings} variant="underline" />
          </p>
          <p className="gets-text">{row.text}</p>
        </div>
      ))}
      <p className="gets-closing">
        Hindi, Tamil, emoji and 60-letter names came through whole in this app. Empty values are the problem.
      </p>
    </section>
  );
}
