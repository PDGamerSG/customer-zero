import { readFileSync } from "node:fs";

const KINDS = ["awkward", "hostile"] as const;
const CONTROL_ID = "ordinary";

export type CustomerKind = (typeof KINDS)[number];

export type Customer = {
  id: string;
  kind: CustomerKind;
  name: string | null;
  note: string;
};

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new Error(`Cannot read customer file ${path}`, { cause });
  }
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function isKind(value: unknown): value is CustomerKind {
  return KINDS.some((kind) => kind === value);
}

function toCustomer(entry: unknown, index: number): Customer {
  if (typeof entry !== "object" || entry === null) {
    throw new Error(`Customer at index ${index} is not an object`);
  }
  const { id, kind, name, note } = entry as Record<string, unknown>;
  if (!isText(id)) throw new Error(`Customer at index ${index} has no id`);
  if (!isKind(kind)) throw new Error(`Customer ${id} has unknown kind: ${String(kind)}`);
  if (name !== null && typeof name !== "string") {
    throw new Error(`Customer ${id} name must be a string or null`);
  }
  if (!isText(note)) throw new Error(`Customer ${id} has no note`);
  return { id, kind, name, note };
}

function assertUniqueIds(customers: Customer[]): void {
  const seen = new Set<string>();
  for (const { id } of customers) {
    if (seen.has(id)) throw new Error(`Duplicate customer id: ${id}`);
    seen.add(id);
  }
}

export function loadCustomers(path: string): Customer[] {
  const data = readJson(path);
  if (!Array.isArray(data)) throw new Error("Customer file must hold a list");
  const customers = data.map((entry, index) => toCustomer(entry, index));
  assertUniqueIds(customers);
  if (!customers.some(({ id }) => id === CONTROL_ID)) {
    throw new Error(`Customer file is missing the "${CONTROL_ID}" control`);
  }
  return customers;
}
