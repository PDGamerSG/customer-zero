// The shape of public/data/render-check.json, written by scripts/build-render-check.ts.

export type CheckedFinding = { rule: string; where: string | null; evidence: string };

export type CheckedEmail = {
  /** Index into cases. */
  c: number;
  /** Index into customers. */
  u: number;
  /** Index into langs. */
  l: number;
  title: string;
  lines: string[];
  findings: CheckedFinding[];
};

export type CheckedCustomer = { id: string; name: string | null; note: string };

export type RenderCheck = {
  target: string;
  cases: string[];
  customers: CheckedCustomer[];
  langs: string[];
  totals: { emails: number; broken: number; findings: number; workItems: number };
  emails: CheckedEmail[];
};
