// An item's events under the part of the crew that did them, as the handoffs tell it.
import type { NightEvent } from "../lib/night-log.ts";
import { plainName } from "./words.ts";

/** `role` is null when the log has no handoff to say who it was. */
export type RoleGroup = { key: number; role: string | null; events: NightEvent[] };

export function handoffSentence({ from, to }: { from: string; to: string }): string {
  return `${plainName(from)} handed over to ${plainName(to)}`;
}

/** A step's end belongs with its start, though the handoff is logged between them. */
function startGroup(groups: RoleGroup[], { kind, detail }: NightEvent): RoleGroup | undefined {
  if (kind !== "step-done" || !detail) return undefined;
  return groups.findLast(({ events }) =>
    events.some((event) => event.kind === "step-start" && event.detail === detail),
  );
}

export function groupByRole(events: NightEvent[]): RoleGroup[] {
  const groups: RoleGroup[] = [];
  let role = events.find(({ handoff }) => handoff)?.handoff?.from ?? null;
  for (const event of events) {
    const by = event.handoff?.from ?? role;
    const last = groups.at(-1);
    const group = startGroup(groups, event) ?? (last?.role === by ? last : undefined);
    if (group) group.events.push(event);
    else groups.push({ key: event.line, role: by, events: [event] });
    role = event.handoff?.to ?? role;
  }
  return groups;
}
