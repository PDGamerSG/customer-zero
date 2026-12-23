// Picking emails out of the render data.
import type { CheckedCustomer, CheckedEmail, RenderCheck } from "../lib/render-check.ts";

export const DATA_URL = "data/render-check.json";
export const VERIFICATION = "access-auth-2fa.code";
export const REJECTION = "document-rejection-confirmed.recipient";

type Fetch = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export async function loadRenderCheck(fetcher: Fetch): Promise<RenderCheck> {
  const response = await fetcher(DATA_URL);
  if (!response.ok) throw new Error(`The emails answered ${response.status}`);
  const data = (await response.json()) as Partial<RenderCheck> | null;
  const lists = [data?.cases, data?.customers, data?.langs, data?.emails];
  if (!data?.totals || !lists.every((list) => Array.isArray(list))) {
    throw new Error("The file is not a render check");
  }
  return data as RenderCheck;
}

export function findEmail(
  data: RenderCheck,
  caseId: string,
  customerId: string,
  lang = "en",
): CheckedEmail | undefined {
  const c = data.cases.indexOf(caseId);
  const u = data.customers.findIndex(({ id }) => id === customerId);
  const l = data.langs.indexOf(lang);
  return data.emails.find((email) => email.c === c && email.u === u && email.l === l);
}

/** The body without the title, which often opens it. */
export function bodyLines({ title, lines }: CheckedEmail): string[] {
  let from = 0;
  while (title !== "" && lines[from] === title) from += 1;
  return lines.slice(from);
}

/** The customers offered in the hero, the empty name first. */
export function heroCustomers({ customers }: RenderCheck): CheckedCustomer[] {
  // A missing name renders the same as an empty one.
  return customers
    .filter(({ id }) => id !== "missing-name")
    .sort((first, second) => Number(second.name === "") - Number(first.name === ""));
}
