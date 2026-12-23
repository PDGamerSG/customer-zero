import type { Git } from "../../src/tools/git.ts";

type Checkout = { branch: string; head: string; uncommitted: Set<string> };
type Commit = { parent: string; files: string[]; subject: string; contents: Map<string, string> };

export type FakeGit = Git & {
  calls: Record<keyof Git, number>;
  /** Heads on the remote, by branch. */
  remote: Map<string, string>;
  base: string;
  /** Stands for work done in a checkout. */
  edit(dir: string, ...files: string[]): void;
  /** Like `edit`, for a file whose content is read back with `fileAt`. */
  write(dir: string, file: string, content: string): void;
};

export function createFakeGit(baseBranch = "main"): FakeGit {
  const checkouts = new Map<string, Checkout>();
  const commits = new Map<string, Commit>();
  const written = new Map<string, Map<string, string>>();
  /** Newest first, down to but without `fromSha`. */
  const since = (fromSha: string, toSha: string): Commit[] => {
    const found: Commit[] = [];
    let sha = toSha;
    for (let commit = commits.get(sha); commit && sha !== fromSha; commit = commits.get(sha)) {
      found.push(commit);
      sha = commit.parent;
    }
    return found;
  };
  const calls: Record<keyof Git, number> = {
    fetch: 0,
    remoteSha: 0,
    baseSha: 0,
    checkoutAt: 0,
    headSha: 0,
    commitCount: 0,
    commitSubjects: 0,
    fileAt: 0,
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
    write(dir, file, content) {
      fake.edit(dir, file);
      const pending = written.get(dir) ?? new Map<string, string>();
      written.set(dir, pending.set(file, content));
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
      return since(fromSha, toSha).length;
    },
    async commitSubjects(dir, fromSha, toSha) {
      calls.commitSubjects += 1;
      return since(fromSha, toSha === "HEAD" ? at(dir).head : toSha).map(({ subject }) => subject);
    },
    async fileAt(dir, sha, path) {
      calls.fileAt += 1;
      const history = since("", sha === "HEAD" ? at(dir).head : sha);
      return history.find(({ contents }) => contents.has(path))?.contents.get(path) ?? null;
    },
    async changedFiles(dir, sinceSha) {
      calls.changedFiles += 1;
      const { head, uncommitted } = at(dir);
      const files = new Set([...uncommitted, ...since(sinceSha, head).flatMap((commit) => commit.files)]);
      return [...files].sort((a, b) => (a < b ? -1 : 1));
    },
    async discard(dir) {
      calls.discard += 1;
      at(dir).uncommitted.clear();
    },
    async commitAll(dir, message) {
      calls.commitAll += 1;
      const checkout = at(dir);
      if (checkout.uncommitted.size === 0) return checkout.head;
      const sha = `commit-${commits.size + 1}`;
      const [subject = ""] = message.split("\n");
      const contents = written.get(dir) ?? new Map<string, string>();
      written.delete(dir);
      commits.set(sha, { parent: checkout.head, files: [...checkout.uncommitted], subject, contents });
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
