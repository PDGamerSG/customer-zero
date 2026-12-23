// What a team lead reads: what waits for them, what went wrong, what was fixed.
import { Tabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";
import { Fixed, NeedsYou, Wrong } from "./Lists.tsx";
import type { Story } from "./story.ts";
import "./Sections.css";

type Part = { id: string; title: string; body: ReactNode };

function partsOf(story: Story): Part[] {
  return [
    { id: "needs-you", title: "Needs you", body: <NeedsYou needs={story.needs} /> },
    { id: "wrong", title: "What went wrong", body: <Wrong problems={story.wrong} /> },
    { id: "fixed", title: "Fixed and merged", body: <Fixed items={story.items} /> },
  ];
}

function Tabbed({ parts }: { parts: Part[] }) {
  return (
    <Tabs.Root defaultValue={parts[0]?.id}>
      <Tabs.List className="Sections-tabs">
        {parts.map(({ id, title }) => (
          <Tabs.Tab key={id} value={id} className="Sections-tab">
            {title}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {parts.map(({ id, body }) => (
        <Tabs.Panel key={id} value={id} className="Sections-panel">
          {body}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

export function Sections({ story, narrow }: { story: Story; narrow: boolean }) {
  const parts = partsOf(story);
  return (
    <div className="Sections">
      {narrow ? (
        <Tabbed parts={parts} />
      ) : (
        parts.map(({ id, title, body }) => (
          <section key={id}>
            <h2>{title}</h2>
            {body}
          </section>
        ))
      )}
    </div>
  );
}
