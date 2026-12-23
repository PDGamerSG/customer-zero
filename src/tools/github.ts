import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { mustRun, runCommand, type CommandRunner } from "./command.ts";

export type PullRequest = {
  number: number;
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  headSha: string;
  mergeSha: string | null;
};
export type ChecksState = "pending" | "passed" | "failed";
export type PullRequestInput = {
  branch: string;
  title: string;
  body: string;
  /** A merged pull request stands for this input only when this was its head. */
  headSha: string;
};

export type GitHub = {
  findPullRequest(branch: string): Promise<PullRequest | null>;
  ensurePullRequest(input: PullRequestInput): Promise<PullRequest>;
  updateBody(number: number, body: string): Promise<void>;
  checks(number: number): Promise<ChecksState>;
  merge(number: number, headSha: string): Promise<PullRequest>;
  /** Posts nothing when the same comment is already there. */
  comment(number: number, body: string): Promise<void>;
};

export type GitHubOptions = {
  repo: string;
  baseBranch: string;
  checkName: string;
  run?: CommandRunner;
  /** Wait between looks for a merge to show. */
  mergeDelayMs?: number;
};

type Context = Required<GitHubOptions>;
type RawPullRequest = {
  number: number;
  url: string;
  state: PullRequest["state"];
  headRefOid: string;
  mergeCommit: { oid: string } | null;
};
type Check = { name?: string; status?: string; conclusion?: string; startedAt?: string };

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const PR_FIELDS = "number,url,state,headRefOid,mergeCommit";
const MERGE_TRIES = 5;
const MERGE_DELAY_MS = 2000;

/** Runs `gh pr <command>`; every call names the repository. */
async function gh(context: Context, command: string, args: string[]): Promise<string> {
  const all = ["pr", command, "--repo", context.repo, ...args];
  return (await mustRun(context.run, "gh", all, {})).stdout;
}

/** Bodies go by file, so their text never meets a command line. */
async function ghWithBody(context: Context, command: string, args: string[], body: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "gh-body-"));
  try {
    const path = join(dir, "body.md");
    writeFileSync(path, body);
    return await gh(context, command, [...args, "--body-file", path]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function toPullRequest(raw: RawPullRequest): PullRequest {
  const { number, url, state, headRefOid, mergeCommit } = raw;
  return { number, url, state, headSha: headRefOid, mergeSha: mergeCommit?.oid ?? null };
}

async function view<T>(context: Context, number: number | string, fields: string): Promise<T> {
  return JSON.parse(await gh(context, "view", [String(number), "--json", fields])) as T;
}

async function viewPullRequest(context: Context, number: number | string): Promise<PullRequest> {
  return toPullRequest(await view<RawPullRequest>(context, number, PR_FIELDS));
}

/** The branch's pull requests, the highest number first. */
async function listPullRequests(context: Context, branch: string): Promise<PullRequest[]> {
  const filter = ["--head", branch, "--base", context.baseBranch, "--state", "all"];
  const output = await gh(context, "list", [...filter, "--json", PR_FIELDS]);
  const found = (JSON.parse(output) as RawPullRequest[]).map(toPullRequest);
  return found.sort((a, b) => b.number - a.number);
}

async function findPullRequest(context: Context, branch: string): Promise<PullRequest | null> {
  const found = await listPullRequests(context, branch);
  return (
    found.find(({ state }) => state === "OPEN") ??
    found.find(({ state }) => state === "MERGED") ??
    null
  );
}

async function updateBody(context: Context, number: number, body: string): Promise<void> {
  await ghWithBody(context, "edit", [String(number)], body);
}

async function ensurePullRequest(context: Context, input: PullRequestInput): Promise<PullRequest> {
  const { branch, title, body, headSha } = input;
  const found = await listPullRequests(context, branch);
  const existing =
    found.find(({ state }) => state === "OPEN") ??
    found.find((one) => one.state === "MERGED" && one.headSha === headSha);
  if (existing?.state === "OPEN") await updateBody(context, existing.number, body);
  if (existing) return existing;
  const args = ["--base", context.baseBranch, "--head", branch, "--title", title];
  const output = await ghWithBody(context, "create", args, body);
  // `create` prints the new pull request's address last, and `view` accepts it.
  return viewPullRequest(context, output.trim().split("\n").at(-1) ?? "");
}

async function checks(context: Context, number: number): Promise<ChecksState> {
  const { statusCheckRollup } = await view<{ statusCheckRollup: Check[] | null }>(
    context,
    number,
    "statusCheckRollup",
  );
  const latest = (statusCheckRollup ?? [])
    .filter(({ name }) => name === context.checkName)
    .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""))
    .at(-1);
  if (latest?.status !== "COMPLETED") return "pending";
  return latest.conclusion === "SUCCESS" ? "passed" : "failed";
}

function isMerged({ state, mergeSha }: PullRequest): boolean {
  return state === "MERGED" && mergeSha !== null;
}

async function merge(context: Context, number: number, headSha: string): Promise<PullRequest> {
  let pullRequest = await viewPullRequest(context, number);
  if (pullRequest.state !== "MERGED") {
    await gh(context, "merge", [String(number), "--squash", "--match-head-commit", headSha]);
    pullRequest = await viewPullRequest(context, number);
  }
  for (let tries = 1; !isMerged(pullRequest) && tries < MERGE_TRIES; tries += 1) {
    await sleep(context.mergeDelayMs);
    pullRequest = await viewPullRequest(context, number);
  }
  if (!isMerged(pullRequest)) throw new Error(`Pull request ${number} does not show as merged yet`);
  return pullRequest;
}

async function comment(context: Context, number: number, body: string): Promise<void> {
  const { comments } = await view<{ comments: { body: string }[] }>(context, number, "comments");
  // GitHub may hand a body back with other line endings.
  const normal = (text: string) => text.replaceAll("\r\n", "\n").trim();
  if (comments.some((posted) => normal(posted.body) === normal(body))) return;
  await ghWithBody(context, "comment", [String(number)], body);
}

export function createGitHub(options: GitHubOptions): GitHub {
  if (!REPO_PATTERN.test(options.repo)) {
    throw new Error(`Repository must look like owner/name: ${options.repo}`);
  }
  const context: Context = {
    ...options,
    run: options.run ?? runCommand,
    mergeDelayMs: options.mergeDelayMs ?? MERGE_DELAY_MS,
  };

  return {
    findPullRequest: (branch) => findPullRequest(context, branch),
    ensurePullRequest: (input) => ensurePullRequest(context, input),
    updateBody: (number, body) => updateBody(context, number, body),
    checks: (number) => checks(context, number),
    merge: (number, headSha) => merge(context, number, headSha),
    comment: (number, body) => comment(context, number, body),
  };
}
