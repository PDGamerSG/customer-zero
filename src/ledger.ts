import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Customer } from "./customers.ts";

export const PAIR_STATUSES = ["clean", "fixed", "parked", "rejected"] as const;
export type PairStatus = (typeof PAIR_STATUSES)[number];

export type PairRow = {
  templateId: string;
  customerId: string;
  templateHash: string;
  status: PairStatus;
  findingRule: string | null;
  prUrl: string | null;
  commitSha: string | null;
  decidedAt: string;
  reason: string | null;
};

export type StatusCounts = Record<PairStatus, number>;

export type Ledger = {
  isSettled(templateId: string, customerId: string, templateHash: string): boolean;
  settle(row: PairRow): void;
  counts(sinceIso: string): StatusCounts;
  close(): void;
};

/** How long a write waits for another process to release the file. */
const BUSY_TIMEOUT_MS = 5000;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pairs (
    template_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    template_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('clean', 'fixed', 'parked', 'rejected')),
    finding_rule TEXT,
    pr_url TEXT,
    commit_sha TEXT,
    decided_at TEXT NOT NULL,
    reason TEXT,
    PRIMARY KEY (template_id, customer_id, template_hash)
  )
`;

/** The one way to compute template_hash: it changes with the template or the customer entry. */
export function hashPair(templateSource: string, customer: Customer): string {
  const { id, kind, name, note } = customer;
  const content = JSON.stringify([templateSource, id, kind, name, note]);
  return createHash("sha256").update(content).digest("hex");
}

/** Dates are compared as text, so they are all stored in one ISO form. */
function toIso(date: string): string {
  return new Date(date).toISOString();
}

export function openLedger(path: string): Ledger {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
  db.exec(SCHEMA);
  const find = db.prepare(
    "SELECT 1 FROM pairs WHERE template_id = ? AND customer_id = ? AND template_hash = ?",
  );
  const insert = db.prepare(`
    INSERT OR REPLACE INTO pairs (template_id, customer_id, template_hash, status,
      finding_rule, pr_url, commit_sha, decided_at, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const countSince = db.prepare(
    "SELECT status, COUNT(*) AS total FROM pairs WHERE decided_at >= ? GROUP BY status",
  );

  return {
    isSettled(templateId, customerId, templateHash) {
      return find.get(templateId, customerId, templateHash) !== undefined;
    },
    settle(row) {
      insert.run(
        row.templateId,
        row.customerId,
        row.templateHash,
        row.status,
        row.findingRule,
        row.prUrl,
        row.commitSha,
        toIso(row.decidedAt),
        row.reason,
      );
    },
    counts(sinceIso) {
      const totals: StatusCounts = { clean: 0, fixed: 0, parked: 0, rejected: 0 };
      for (const { status, total } of countSince.all(toIso(sinceIso))) {
        totals[status as PairStatus] = Number(total);
      }
      return totals;
    },
    close() {
      db.close();
    },
  };
}
