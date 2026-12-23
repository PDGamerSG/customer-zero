// Which run is on the page: a published one, or a file the visitor opened.
import { useCallback, useEffect, useRef, useState } from "react";
import { cleanText } from "../lib/clean-text.ts";
import { LOAD_FAILED_TEXT, loadRun, loadRunList, storyFrom, type Loaded } from "./load.ts";
import { pickRun, type RunEntry } from "./runs.ts";
import type { Story } from "./story.ts";
import { NOT_A_LOG_TEXT } from "./words.ts";

export type Shown = {
  story: Story;
  label: string;
  trial: boolean;
  /** Null for a file the visitor opened. */
  runId: string | null;
  /** Changes with each load, so that the line is drawn afresh. */
  version: number;
};

export type NightState = {
  runs: RunEntry[];
  shown: Shown | null;
  error: string | null;
  loading: boolean;
  selectRun: (id: string) => void;
  openFile: (file: File) => void;
};

const fetcher = (path: string): Promise<Response> => fetch(path);

type Source = Pick<Shown, "label" | "trial" | "runId">;

/** Only the latest request may change the page. */
function useLatestLoad() {
  const latest = useRef(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = useCallback(async (source: Source, loading: Promise<Loaded>) => {
    const version = ++latest.current;
    const loaded = await loading;
    if (version !== latest.current) return;
    if ("story" in loaded) setShown({ ...source, story: loaded.story, version });
    const failure = "error" in loaded ? loaded.error : null;
    setError(failure && (failure === "unreachable" ? LOAD_FAILED_TEXT : NOT_A_LOG_TEXT));
  }, []);
  return { shown, error, show, latest };
}

export function useNight(): NightState {
  const [runs, setRuns] = useState<RunEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const { shown, error, show, latest } = useLatestLoad();

  const showRun = useCallback(
    (run: RunEntry) =>
      show({ label: run.label, trial: run.trial === true, runId: run.id }, loadRun(fetcher, run)),
    [show],
  );

  useEffect(() => {
    const before = latest.current;
    const start = async () => {
      const list = await loadRunList(fetcher);
      setRuns(list);
      const run = pickRun(list, window.location.search);
      // A file opened while the list was loading stays on the page.
      if (run && latest.current === before) await showRun(run);
      setLoading(false);
    };
    void start();
  }, [showRun, latest]);

  const selectRun = (id: string) => {
    const run = runs.find((entry) => entry.id === id);
    if (!run) return;
    window.history.replaceState(null, "", `?run=${encodeURIComponent(id)}`);
    void showRun(run);
  };

  const openFile = useCallback(
    (file: File) => {
      const source = { label: cleanText(file.name), trial: false, runId: null };
      void show(source, file.text().then((text) => storyFrom(text), () => ({ error: "not-a-log" })));
    },
    [show],
  );

  return { runs, shown, error, loading, selectRun, openFile };
}
