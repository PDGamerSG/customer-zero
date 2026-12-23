import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Customer } from "../src/customers.ts";
import { hashPair, openLedger, type PairRow } from "../src/ledger.ts";

const dir = mkdtempSync(join(tmpdir(), "ledger-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const since = "2026-12-22T00:00:00Z";
const settled: PairRow = {
  templateId: "welcome",
  customerId: "hindi",
  templateHash: "a",
  status: "clean",
  findingRule: null,
  prUrl: null,
  commitSha: null,
  decidedAt: "2026-12-22T01:00:00Z",
  reason: null,
};

test("a settled pair is settled until its hash changes", () => {
  const ledger = openLedger(join(dir, "nested", "settle.sqlite"));
  assert.equal(ledger.isSettled("welcome", "hindi", "a"), false);
  ledger.settle(settled);
  assert.equal(ledger.isSettled("welcome", "hindi", "a"), true);
  assert.equal(ledger.isSettled("welcome", "hindi", "b"), false);
  assert.equal(ledger.isSettled("welcome", "tamil", "a"), false);
  ledger.close();
});

test("counts every status at or after a time, replacing a settled row", () => {
  const ledger = openLedger(join(dir, "counts.sqlite"));
  assert.deepEqual(ledger.counts(since), { clean: 0, fixed: 0, parked: 0, rejected: 0 });
  ledger.settle(settled);
  ledger.settle({ ...settled, status: "fixed" });
  ledger.settle({ ...settled, customerId: "tamil", status: "parked", decidedAt: since });
  ledger.settle({ ...settled, customerId: "emoji", decidedAt: "2026-12-21T23:59:59Z" });
  assert.deepEqual(ledger.counts(since), { clean: 0, fixed: 1, parked: 1, rejected: 0 });
  ledger.close();
});

test("keeps rows when the file is opened again", () => {
  const path = join(dir, "reopen.sqlite");
  const first = openLedger(path);
  first.settle({ ...settled, status: "rejected" });
  first.close();
  const second = openLedger(path);
  assert.equal(second.isSettled("welcome", "hindi", "a"), true);
  assert.equal(second.counts(since).rejected, 1);
  second.close();
});

test("two open ledgers on one file see each other's rows", () => {
  const path = join(dir, "shared.sqlite");
  const first = openLedger(path);
  const second = openLedger(path);
  first.settle(settled);
  second.settle({ ...settled, customerId: "tamil" });
  assert.equal(second.isSettled("welcome", "hindi", "a"), true);
  assert.equal(first.isSettled("welcome", "tamil", "a"), true);
  first.close();
  second.close();
});

test("the hash follows the template and the customer entry", () => {
  const customer: Customer = { id: "one-name", kind: "awkward", name: "Asha", note: "n" };
  const hash = hashPair("Hi {name}", customer);
  assert.match(hash, /^[0-9a-f]{64}$/);
  const reordered: Customer = { note: "n", name: "Asha", kind: "awkward", id: "one-name" };
  assert.equal(hashPair("Hi {name}", reordered), hash);
  assert.notEqual(hashPair("Hello {name}", customer), hash);
  assert.notEqual(hashPair("Hi {name}", { ...customer, name: null }), hash);
});
