import type { Git } from "../../src/tools/git.ts";

type Checkout = { branch: string; head: string; uncommitted: Set<string> };
type Commit = { parent: string; files: string[] };

export type FakeGit = Git & {
  calls: Record<keyof Git, number>;
  /** Heads on the remote, by branch. */
  remote: Map<string, string>;
  base: string;
  /** Stands for work done in a checkout. */
  edit(dir: string, ...files: string[]): void;
};

export function createFakeGit(baseBranch = "main"): FakeGit {
  const checkouts = new Map<string, Checkout>();
  const commits = new Map<string, Commit>();
  const calls: Record<keyof Git, number> = {
    fetch: 0,
    remoteSha: 0,
    baseSha: 0,
    checkoutAt: 0,
    headSha: 0,
    commitCount: 0,
    changedFiles: 0,
    discard: 0,
    commitAll: 0,
    push: 0,
    updateMain: 0,
  };
  const at = (dir: string): Checkout => {
    const checkout = checkouts.get(dir);
    if (!checkout) throw new Error(`No checkout at ${dir}`);
    return checkout;
  };

  const fake: FakeGit = {
    calls,
    remote: new Map(),
    base: "base-0",
    edit(dir, ...files) {
      for (const file of files) at(dir).uncommitted.add(file);
    },
    async fetch() {
      calls.fetch += 1;
    },
    async remoteSha(branch) {
      calls.remoteSha += 1;
      return fake.remote.get(branch) ?? null;
    },
    async baseSha() {
      calls.baseSha += 1;
      return fake.base;
    },
    async checkoutAt(dir, branch, sha) {
      calls.checkoutAt += 1;
      checkouts.set(dir, { branch, head: sha, uncommitted: new Set() });
    },
    async headSha(dir) {
      calls.headSha += 1;
      return at(dir).head;
    },
    async commitCount(_dir, fromSha, toSha) {
      calls.commitCount += 1;
      let count = 0;
      let sha = toSha;
      for (let commit = commits.get(sha); commit && sha !== fromSha; commit = commits.get(sha)) {
        count += 1;
        sha = commit.parent;
      }
      return count;
    },
    async changedFiles(dir, sinceSha) {
      calls.changedFiles += 1;
      const { head, uncommitted } = at(dir);
      const files = new Set(uncommitted);
      let sha = head;
      for (let commit = commits.get(sha); commit && sha !== sinceSha; commit = commits.get(sha)) {
        for (const file of commit.files) files.add(file);
        sha = commit.parent;
      }
      return [...files].sort((a, b) => (a < b ? -1 : 1));
    },
    async discard(dir) {
      calls.discard += 1;
      at(dir).uncommitted.clear();
    },
    async commitAll(dir) {
      calls.commitAll += 1;
      const checkout = at(dir);
      if (checkout.uncommitted.size === 0) return checkout.head;
      const sha = `commit-${commits.size + 1}`;
      commits.set(sha, { parent: checkout.head, files: [...checkout.uncommitted] });
      checkout.head = sha;
      checkout.uncommitted.clear();
      return sha;
    },
    async push(dir, branch) {
      calls.push += 1;
      if (branch === baseBranch) throw new Error(`Refusing to push the base branch ${branch}`);
      fake.remote.set(branch, at(dir).head);
    },
    async updateMain() {
      calls.updateMain += 1;
    },
  };
  return fake;
}
