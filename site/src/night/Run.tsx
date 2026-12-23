import { useMemo, useState } from "react";
import { ItemDetail } from "./ItemDetail.tsx";
import { ItemName } from "./ItemName.tsx";
import { NightLine } from "./NightLine.tsx";
import { NightList } from "./NightList.tsx";
import { Panel } from "./Panel.tsx";
import { RestartDetail } from "./RestartDetail.tsx";
import { Sections } from "./Sections.tsx";
import type { Story } from "./story.ts";
import { buildTimeline } from "./timeline.ts";
import { useNarrow } from "./use-browser.ts";
import { cutLinesNote, NO_END_TEXT, resultSentence, timingLine } from "./words.ts";
import "./Run.css";

export type Choice = { type: "item"; id: string } | { type: "restart"; line: number };

function Result({ story: { night, needs } }: { story: Story }) {
  const cut = night.skippedLines.length;
  return (
    <section className="Run-result">
      <h1>{resultSentence(night.totals.fixesMerged, needs.length)}</h1>
      <p>{timingLine(night)}</p>
      {night.hostileLine && <p>{night.hostileLine}</p>}
      {!night.endedAt && <p>{NO_END_TEXT}</p>}
      {cut > 0 && <p>{cutLinesNote(cut)}</p>}
    </section>
  );
}

type DetailProps = { story: Story; choice: Choice | null; open: boolean; close: () => void };

function Detail({ story, choice, open, close }: DetailProps) {
  const item = choice?.type === "item" ? story.items.find(({ id }) => id === choice.id) : undefined;
  const restart =
    choice?.type === "restart" ? story.restarts.find(({ line }) => line === choice.line) : undefined;
  const title = item ? <ItemName name={item.name} customer={item.customer} /> : restart?.label;
  return (
    <Panel open={open} title={title} close={close}>
      {item && <ItemDetail item={item} />}
      {restart && <RestartDetail restart={restart} />}
    </Panel>
  );
}

/** One loaded run: the result, the night line, the details and the three lists. */
export function Run({ story }: { story: Story }) {
  const timeline = useMemo(() => buildTimeline(story), [story]);
  const narrow = useNarrow();
  // The choice outlives the panel, so that it stays drawn while the panel slides away.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [open, setOpen] = useState(false);
  const choose = (next: Choice) => {
    setChoice(next);
    setOpen(true);
  };
  const Line = narrow ? NightList : NightLine;
  return (
    <>
      <Result story={story} />
      <Line timeline={timeline} choose={choose} />
      <Detail story={story} choice={choice} open={open} close={() => setOpen(false)} />
      <Sections story={story} narrow={narrow} />
    </>
  );
}
