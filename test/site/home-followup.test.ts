import assert from "node:assert/strict";
import { test } from "node:test";
import { emailName } from "../../site/src/home/labels.ts";
import { fixFor, loadCrewNight } from "../../site/src/home/night-fixes.ts";
import { layoutWall } from "../../site/src/home/wall-layout.ts";
import type { Fetcher } from "../../site/src/night/load.ts";

test("writes an email id in plain words", () => {
  assert.equal(emailName("document-invite.first-send"), "Document invite, first send");
  assert.equal(emailName("access-auth-2fa.code"), "Access auth 2FA, code");
  assert.equal(emailName("plain"), "Plain");
  assert.equal(emailName(""), "");
});

test("on a phone, one customer's envelopes line up in a column", () => {
  const members = Array.from({ length: 32 }, (_, at) => at);
  const groups = [{ label: "a", members }];
  const phone = layoutWall(groups, "email", 288, 8);
  assert.equal(new Set(phone.points.map(({ x }) => x)).size, 4);
  assert.equal(phone.points[3]?.x, phone.points[11]?.x);
  // A count with no parts keeps its own width.
  assert.equal(new Set(layoutWall(groups, "email", 288, 7).points.map(({ x }) => x)).size, 7);
  assert.ok(new Set(layoutWall(groups, "email", 1200, 8).points.map(({ x }) => x)).size > 4);
});

test("leaves the same gap under a name in every order", () => {
  for (const sort of ["email", "result"] as const) {
    const { labels, points } = layoutWall([{ label: "a", members: [0] }], sort, 800);
    assert.equal((points[0]?.y ?? 0) - (labels[0]?.height ?? 0), 6);
  }
});

function line(seq: number, kind: string, data: object = {}): string {
  const ts = new Date(Date.UTC(2026, 0, 1, 18, seq)).toISOString();
  return JSON.stringify({ ts, runId: "test-run", seq, kind, data });
}

const PR = "https://github.com/example/app/pull/";

function merged(seq: number, itemId: string, templateId: string, customerId = "no-name"): string[] {
  const pair = { itemId, templateId, customerId };
  return [
    line(seq, "fix-result", { ...pair, ok: true, after: `after ${itemId}` }),
    line(seq + 1, "pr-merged", { ...pair, prUrl: `${PR}${itemId}` }),
  ];
}

const parked = (seq: number, itemId: string, customerId: string, reason: string): string =>
  line(seq, "parked", { itemId, templateId: "other.case", customerId, reason });

const LOG = [
  line(0, "run-start"),
  ...merged(1, "a", "invite.resend"),
  ...merged(3, "b", "invite.first-send"),
  ...merged(5, "c", "secret.case", "hostile-link"),
  parked(7, "d", "no-name", "same"),
  parked(8, "e", "no-name", "same"),
  parked(9, "f", "one-name", "same"),
  line(10, "run-end"),
].join("\n");

const served =
  (files: Record<string, string>): Fetcher =>
  async (path) => {
    const body = files[path];
    return new Response(body ?? "", { status: body === undefined ? 404 : 200 });
  };

const runs = (...entries: { id: string; trial?: boolean }[]) =>
  JSON.stringify(entries.map((entry) => ({ label: entry.id, path: `data/${entry.id}.jsonl`, ...entry })));

test("reads the last run that is not a trial and matches fixes by kind of email", async () => {
  const night = await loadCrewNight(
    served({
      "./data/runs.json": runs({ id: "real" }, { id: "test", trial: true }),
      "data/real.jsonl": LOG,
    }),
  );
  assert.ok(night);
  assert.equal(night.merged, 3);
  assert.equal(night.left, 2);
  assert.equal(night.href, "./night.html?run=real");
  assert.deepEqual(fixFor(night.items, "invite.first-send"), { after: "after b", prUrl: `${PR}b` });
  assert.deepEqual(fixFor(night.items, "invite.another"), { after: "after a", prUrl: `${PR}a` });
  assert.equal(fixFor(night.items, "secret.case"), null);
  assert.equal(fixFor(night.items, "other.case"), null);
});

test("says nothing when there is no run to read", async () => {
  const trialOnly = runs({ id: "test", trial: true });
  assert.equal(await loadCrewNight(served({})), null);
  assert.equal(await loadCrewNight(served({ "./data/runs.json": trialOnly })), null);
  assert.equal(await loadCrewNight(served({ "./data/runs.json": runs({ id: "gone" }) })), null);
});
