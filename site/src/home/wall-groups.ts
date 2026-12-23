// How the emails on the wall are grouped for each sort.
import type { RenderCheck } from "../lib/render-check.ts";
import { customerLabel, emailName, formatCount } from "./labels.ts";

export type SortBy = "email" | "customer" | "result";

export type Group = { label: string; members: number[] };

type Sorter = {
  labels: (data: RenderCheck) => string[];
  groupOf: (data: RenderCheck, at: number) => number;
};

const SORTERS: Record<SortBy, Sorter> = {
  email: {
    labels: (data) => data.cases.map(emailName),
    groupOf: (data, at) => data.emails[at]?.c ?? 0,
  },
  customer: {
    labels: (data) => data.customers.map((customer) => customerLabel(customer)),
    groupOf: (data, at) => data.emails[at]?.u ?? 0,
  },
  result: {
    labels: () => ["Came out wrong", "Came through whole"],
    groupOf: (data, at) => ((data.emails[at]?.findings.length ?? 0) > 0 ? 0 : 1),
  },
};

export function groupsFor(data: RenderCheck, sort: SortBy): Group[] {
  const { labels, groupOf } = SORTERS[sort];
  const groups: Group[] = labels(data).map((label) => ({ label, members: [] }));
  data.emails.forEach((_, at) => groups[groupOf(data, at)]?.members.push(at));
  if (sort !== "result") return groups;
  return groups.map(({ label, members }) => ({
    label: `${label}: ${formatCount(members.length)}`,
    members,
  }));
}

/** The next or previous email as the wall lists them, going round at the ends. */
export function stepThrough(groups: Group[], at: number, step: number): number {
  const order = groups.flatMap(({ members }) => members);
  const here = order.indexOf(at);
  if (here === -1) return at;
  return order[(here + step + order.length) % order.length] ?? at;
}
