import { useState } from "react";
import { Footer } from "./Footer.tsx";
import { Header } from "./Header.tsx";
import { OpenLog } from "./OpenLog.tsx";
import { Run } from "./Run.tsx";
import { useFileDrop } from "./use-browser.ts";
import { useNight, type NightState } from "./use-night.ts";
import "./Night.css";

function Empty({ openFile }: { openFile: NightState["openFile"] }) {
  return (
    <section className="Night-empty">
      <h1>No night has been recorded yet.</h1>
      <p>
        When the crew finishes a run, its log appears here. To look at a log you already have, open
        the file.
      </p>
      <OpenLog open={openFile} />
    </section>
  );
}

function Body({ state }: { state: NightState }) {
  if (state.shown) return <Run key={state.shown.version} story={state.shown.story} />;
  if (state.loading) return <p>Loading the run log.</p>;
  // A published run that failed to load is not the same as no night at all.
  if (state.runs.length > 0) return <OpenLog open={state.openFile} />;
  return <Empty openFile={state.openFile} />;
}

export function Night() {
  const state = useNight();
  const [dragging, setDragging] = useState(false);
  useFileDrop(state.openFile);
  return (
    <div
      className={dragging ? "Night Night-dragging" : "Night"}
      onDragEnter={() => setDragging(true)}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={() => setDragging(false)}
    >
      <Header state={state} />
      <main>
        {state.error && (
          <p className="Night-error" role="alert">
            {state.error}
          </p>
        )}
        <Body state={state} />
      </main>
      <Footer />
    </div>
  );
}
