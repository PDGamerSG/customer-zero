import { OpenLog } from "./OpenLog.tsx";
import { RunSelect } from "./RunSelect.tsx";
import type { NightState } from "./use-night.ts";
import "./Header.css";

export function Header({ state }: { state: NightState }) {
  const { runs, shown, selectRun, openFile } = state;
  return (
    <header className="Header">
      <a className="Header-home" href="./index.html">
        Customer Zero
      </a>
      {shown && (
        <p className="Header-run">
          <span>{shown.label}</span>
          {shown.trial && <span className="Header-trial">Trial run</span>}
        </p>
      )}
      {runs.length > 1 && (
        <RunSelect runs={runs} value={shown?.runId ?? null} select={selectRun} />
      )}
      {shown && <OpenLog open={openFile} />}
    </header>
  );
}
