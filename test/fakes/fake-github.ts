import type { ChecksState, GitHub, PullRequest } from "../../src/tools/github.ts";
import { nextAnswer } from "./queue.ts";

export type FakePullRequest = PullRequest & {
  branch: string;
  title: string;
  body: string;
  comments: string[];
};

export type FakeGitHub = GitHub & {
  calls: Record<keyof GitHub, number>;
  /** How many pull requests were opened. */
  created: number;
  pullRequests: FakePullRequest[];
  checkStates: ChecksState[];
};

/** `headOf` gives a branch's current head, for example from the fake git's remote. */
export function createFakeGitHub(headOf?: (branch: string) => string | null): FakeGitHub {
  const calls: Record<keyof GitHub, number> = {
    findPullRequest: 0,
    ensurePullRequest: 0,
    updateBody: 0,
    checks: 0,
    merge: 0,
    comment: 0,
  };
  const get = (number: number): FakePullRequest => {
    const found = fake.pullRequests.find((pullRequest) => pullRequest.number === number);
    if (!found) throw new Error(`No pull request ${number}`);
    return found;
  };
  const current = (pullRequest: FakePullRequest): string =>
    headOf?.(pullRequest.branch) ?? pullRequest.headSha;
  const publicView = (pullRequest: FakePullRequest): PullRequest => {
    const { number, url, state, mergeSha } = pullRequest;
    const headSha = state === "OPEN" ? current(pullRequest) : pullRequest.headSha;
    return { number, url, state, headSha, mergeSha };
  };
  /** The open one, else the newest merged one, with `headSha` if that is given. */
  const find = (branch: string, headSha?: string): FakePullRequest | undefined => {
    const ofBranch = fake.pullRequests.filter((pullRequest) => pullRequest.branch === branch).reverse();
    return (
      ofBranch.find(({ state }) => state === "OPEN") ??
      ofBranch.find((one) => one.state === "MERGED" && (!headSha || one.headSha === headSha))
    );
  };
  const open = (branch: string, title: string, body: string): FakePullRequest => {
    fake.created += 1;
    const number = fake.pullRequests.length + 1;
    const pullRequest: FakePullRequest = {
      number,
      url: `https://github.test/owner/name/pull/${number}`,
      state: "OPEN",
      headSha: headOf?.(branch) ?? `head-${number}`,
      mergeSha: null,
      branch,
      title,
      body,
      comments: [],
    };
    fake.pullRequests.push(pullRequest);
    return pullRequest;
  };

  const fake: FakeGitHub = {
    calls,
    created: 0,
    pullRequests: [],
    checkStates: ["passed"],
    async findPullRequest(branch) {
      calls.findPullRequest += 1;
      const found = find(branch);
      return found ? publicView(found) : null;
    },
    async ensurePullRequest({ branch, title, body, headSha }) {
      calls.ensurePullRequest += 1;
      const found = find(branch, headSha);
      if (found?.state === "OPEN") found.body = body;
      return publicView(found ?? open(branch, title, body));
    },
    async updateBody(number, body) {
      calls.updateBody += 1;
      get(number).body = body;
    },
    async checks(number) {
      calls.checks += 1;
      get(number);
      return nextAnswer(fake.checkStates);
    },
    async merge(number, headSha) {
      calls.merge += 1;
      const pullRequest = get(number);
      if (pullRequest.state === "MERGED") return publicView(pullRequest);
      // Without `headOf` the fake cannot know the head, so it takes the caller's.
      if (pullRequest.state === "CLOSED" || (headOf && current(pullRequest) !== headSha)) {
        throw new Error(`Pull request ${number} cannot be merged at ${headSha}`);
      }
      Object.assign(pullRequest, { state: "MERGED", headSha, mergeSha: `merge-${number}` });
      return publicView(pullRequest);
    },
    async comment(number, body) {
      calls.comment += 1;
      const { comments } = get(number);
      if (!comments.includes(body)) comments.push(body);
    },
  };
  return fake;
}
