import type { RenderCheck } from "../lib/render-check.ts";
import { customerLabel, emailName, languageLabel } from "./labels.ts";
import { useWallCanvas } from "./useWallCanvas.ts";
import type { Group, SortBy } from "./wall-groups.ts";
import "./WallCanvas.css";

type Props = { data: RenderCheck; groups: Group[]; sort: SortBy; onPick: (at: number) => void };

function Tip({ data, at }: { data: RenderCheck; at: number }) {
  const email = data.emails[at];
  if (!email) return null;
  return (
    <>
      <span>{emailName(data.cases[email.c] ?? "")}</span>
      <span>{customerLabel(data.customers[email.u])}</span>
      <span>{languageLabel(data.langs[email.l])}</span>
    </>
  );
}

export function WallCanvas({ data, groups, sort, onPick }: Props) {
  const { box, canvas, layout, hover, point, leave, pick } = useWallCanvas(data, groups, sort);
  const spot = layout?.points[hover];
  const flip = spot && spot.x > (box.current?.clientWidth ?? 0) / 2;
  return (
    <div ref={box} className="wallcanvas" style={{ height: layout?.height }}>
      {layout?.labels.map((label) => (
        <p
          key={label.text}
          className="wallcanvas-label"
          style={{ left: label.x, top: label.y, width: label.width, height: label.height }}
          title={label.text}
        >
          {label.text}
        </p>
      ))}
      <canvas
        ref={canvas}
        className="wallcanvas-canvas"
        aria-hidden="true"
        onPointerMove={point}
        onPointerLeave={leave}
        onClick={(event) => {
          const at = pick(event);
          if (at !== -1) onPick(at);
        }}
      />
      {spot && (
        <div
          className={flip ? "wallcanvas-tip is-left" : "wallcanvas-tip"}
          style={{ left: spot.x, top: spot.y }}
          aria-hidden="true"
        >
          <Tip data={data} at={hover} />
        </div>
      )}
    </div>
  );
}
