import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { mustRun, runCommand, type CommandResult, type CommandRunner } from "./command.ts";

export type Git = {
  fetch(): Promise<void>;
  remoteSha(branch: string): Promise<string | null>;
  baseSha(): Promise<string>;
  /** Makes `dir` a clean checkout of `branch` at exactly `sha`, whatever was there before. */
  checkoutAt(dir: string, branch: string, sha: string): Promise<void>;
  headSha(dir: string): Promise<string>;
  /** The commits reachable from `toSha` and not from `fromSha`. */
  commitCount(dir: string, fromSha: string, toSha: string): Promise<number>;
  /** The subjects of the commits that `commitCount` counts. */
  commitSubjects(dir: string, fromSha: string, toSha: string): Promise<string[]>;
  /** A file's content as committed at `sha`, or null when it is not there. */
  fileAt(dir: string, sha: string, path: string): Promise<string | null>;
  /** Committed since `sinceSha`, uncommitted and untracked. */
  changedFiles(dir: string, sinceSha: string): Promise<string[]>;
  discard(dir: string): Promise<void>;
  /** Stages everything, commits if there is something, returns the head. */
  commitAll(dir: string, message: string): Promise<string>;
  push(dir: string, branch: string): Promise<void>;
  /** The main clone: fetch, then fast-forward its checked-out base branch. */
  updateMain(): Promise<void>;
};

export type GitOptions = {
  repoPath: string;
  remote: string;
  baseBranch: string;
  links: string[];
  run?: CommandRunner;
};

type Context = Required<GitOptions>;
type Worktree = { path: string; branch: string | null; locked: boolean };

/** The target's hooks need a full install, and checkout, merge and push run them too. */
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];
const FALLBACK_AUTHOR = [
  "-c",
  "user.name=Customer Zero",
  "-c",
  "user.email=customer-zero@users.noreply.github.com",
];

function gitEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_TERMINAL_PROMPT: "0" };
}

/** For commands whose exit code is the answer. */
function tryGit(context: Context, cwd: string, args: string[]): Promise<CommandResult> {
  return context.run("git", [...NO_HOOKS, ...args], { cwd, env: gitEnv() });
}

async function git(context: Context, cwd: string, ...args: string[]): Promise<string> {
  const result = await mustRun(context.run, "git", [...NO_HOOKS, ...args], { cwd, env: gitEnv() });
  return result.stdout;
}

async function gitLine(context: Context, cwd: string, ...args: string[]): Promise<string> {
  return (await git(context, cwd, ...args)).trim();
}

function nulList(output: string): string[] {
  return output.split("\0").filter((entry) => entry !== "");
}

/** The real path, also for a folder that does not exist yet. */
function realPath(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPath(parent), basename(path));
}

function parseWorktree(record: string): Worktree {
  const fields = record.split("\0");
  const value = (name: string) => fields.find((field) => field.startsWith(`${name} `))?.slice(name.length + 1);
  return {
    path: value("worktree") ?? "",
    branch: value("branch") ?? null,
    locked: fields.some((field) => field === "locked" || field.startsWith("locked ")),
  };
}

async function listWorktrees(context: Context): Promise<Worktree[]> {
  const output = await git(context, context.repoPath, "worktree", "list", "--porcelain", "-z");
  return output.split("\0\0").filter((record) => record !== "").map(parseWorktree);
}

/** Removes lock files left by a killed process; the caller guarantees nothing else holds them. */
async function removeLocks(context: Context, cwd: string, names: string[]): Promise<void> {
  const args = names.flatMap((name) => ["--git-path", name]);
  const paths = (await gitLine(context, cwd, "rev-parse", ...args)).split("\n");
  for (const path of paths) rmSync(resolve(cwd, path), { force: true });
}

function worktreeLocks(branch: string): string[] {
  return ["index.lock", "HEAD.lock", `refs/heads/${branch}.lock`];
}

/**
 * Forgets registrations whose checkout is gone. `prune` alone keeps the locked ones,
 * and a killed `worktree add` leaves its worktree locked.
 */
async function dropBroken(context: Context, worktrees: Worktree[]): Promise<Worktree[]> {
  const broken = worktrees.filter(({ path }) => !existsSync(join(path, ".git")));
  for (const { path, locked } of broken) {
    if (locked) await git(context, context.repoPath, "worktree", "unlock", path);
  }
  if (broken.length > 0) await git(context, context.repoPath, "worktree", "prune");
  return worktrees.filter((worktree) => !broken.includes(worktree));
}

/** The worktrees that are `dir` or have `branch` checked out. */
async function involvedWorktrees(context: Context, dir: string, branch: string) {
  await git(context, context.repoPath, "worktree", "prune");
  const target = realPath(dir);
  const ref = `refs/heads/${branch}`;
  const isTarget = (worktree: Worktree) => realPath(worktree.path) === target;
  const all = await listWorktrees(context);
  const usable = await dropBroken(context, all.filter((w) => isTarget(w) || w.branch === ref));
  return {
    registered: usable.some(isTarget),
    others: usable.filter((w) => !isTarget(w)),
  };
}

function cleanArgs({ links }: Context): string[] {
  return ["clean", "-fd", ...links.flatMap((link) => ["-e", `/${link}`])];
}

async function resetAndClean(context: Context, dir: string): Promise<void> {
  await git(context, dir, "reset", "--hard", "HEAD");
  await git(context, dir, ...cleanArgs(context));
}

async function addWorktree(context: Context, dir: string, branch: string, sha: string): Promise<void> {
  if (existsSync(dir)) {
    throw new Error(`Refusing to use ${dir}: it exists and is not a worktree of ${context.repoPath}`);
  }
  mkdirSync(dirname(dir), { recursive: true });
  await removeLocks(context, context.repoPath, [`refs/heads/${branch}.lock`]);
  await git(context, context.repoPath, "worktree", "add", "--force", "-B", branch, dir, sha);
}

async function resetWorktree(context: Context, dir: string, branch: string, sha: string): Promise<void> {
  await removeLocks(context, dir, worktreeLocks(branch));
  await git(context, dir, "checkout", "--force", "-B", branch, sha);
  await resetAndClean(context, dir);
}

function isPresent(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

function createLinks({ repoPath, links }: Context, dir: string): void {
  for (const link of links) {
    const source = join(repoPath, link);
    const path = join(dir, link);
    if (!existsSync(source) || isPresent(path)) continue;
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(source, path);
  }
}

async function checkoutAt(context: Context, dir: string, branch: string, sha: string): Promise<void> {
  if (branch === context.baseBranch) throw new Error(`Refusing to move the base branch ${branch}`);
  if (realPath(dir) === realPath(context.repoPath)) {
    throw new Error(`Refusing to use the main clone ${dir} as a worktree`);
  }
  const { registered, others } = await involvedWorktrees(context, dir, branch);
  for (const { path } of others) {
    await removeLocks(context, path, worktreeLocks(branch));
    await git(context, path, "checkout", "--detach");
  }
  const place = registered ? resetWorktree : addWorktree;
  await place(context, dir, branch, sha);
  createLinks(context, dir);
}

async function remoteSha(context: Context, branch: string): Promise<string | null> {
  const ref = `refs/heads/${branch}`;
  const output = await git(context, context.repoPath, "ls-remote", "--heads", context.remote, ref);
  const line = output.split("\n").find((entry) => entry.endsWith(`\t${ref}`));
  return line?.split("\t")[0] ?? null;
}

function headSha(context: Context, dir: string): Promise<string> {
  return gitLine(context, dir, "rev-parse", "HEAD");
}

async function commitCount(context: Context, dir: string, fromSha: string, toSha: string): Promise<number> {
  return Number(await gitLine(context, dir, "rev-list", "--count", `${fromSha}..${toSha}`, "--"));
}

async function commitSubjects(context: Context, dir: string, fromSha: string, toSha: string): Promise<string[]> {
  const output = await git(context, dir, "log", "-z", "--format=%s", `${fromSha}..${toSha}`, "--");
  return nulList(output);
}

async function fileAt(context: Context, dir: string, sha: string, path: string): Promise<string | null> {
  const result = await tryGit(context, dir, ["cat-file", "blob", `${sha}:${path}`]);
  return result.code === 0 ? result.stdout : null;
}

async function changedFiles(context: Context, dir: string, sinceSha: string): Promise<string[]> {
  const diff = ["diff", "--name-only", "--no-renames", "-z"];
  const outputs = [
    await git(context, dir, ...diff, sinceSha, "HEAD", "--"),
    await git(context, dir, ...diff, "HEAD", "--"),
    await git(context, dir, "ls-files", "--others", "--exclude-standard", "-z"),
  ];
  const isLinked = (file: string) =>
    context.links.some((link) => file === link || file.startsWith(`${link}/`));
  const files = new Set(outputs.flatMap(nulList).filter((file) => !isLinked(file)));
  return [...files].sort((a, b) => (a < b ? -1 : 1));
}

async function stageAll(context: Context, dir: string): Promise<void> {
  await git(context, dir, "add", "-A");
  // Unstaged afterwards: an exclude pathspec makes `add` fail when the link is also ignored.
  if (context.links.length === 0) return;
  await git(context, dir, "reset", "-q", "--", ...context.links.map((link) => `:(literal)${link}`));
}

async function authorArgs(context: Context, dir: string): Promise<string[]> {
  const email = await tryGit(context, dir, ["config", "user.email"]);
  return email.stdout.trim() === "" ? FALLBACK_AUTHOR : [];
}

async function commitAll(context: Context, dir: string, message: string): Promise<string> {
  await stageAll(context, dir);
  const staged = await tryGit(context, dir, ["diff", "--cached", "--quiet"]);
  if (staged.code !== 0) {
    await git(context, dir, ...(await authorArgs(context, dir)), "commit", "-q", "-m", message);
  }
  return headSha(context, dir);
}

async function push(context: Context, dir: string, branch: string): Promise<void> {
  if (branch === context.baseBranch) throw new Error(`Refusing to push the base branch ${branch}`);
  const head = await headSha(context, dir);
  const current = await remoteSha(context, branch);
  if (current === head) return;
  const ref = `refs/heads/${branch}`;
  const lease = `--force-with-lease=${ref}:${current ?? ""}`;
  await git(context, dir, "push", lease, context.remote, `${head}:${ref}`);
}

async function fetchBase(context: Context): Promise<void> {
  await git(context, context.repoPath, "fetch", context.remote, context.baseBranch);
}

async function updateMain(context: Context): Promise<void> {
  const { repoPath, remote, baseBranch } = context;
  const current = await tryGit(context, repoPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (current.stdout.trim() !== baseBranch) {
    throw new Error(`Cannot update ${repoPath}: it is not on the base branch ${baseBranch}`);
  }
  const changes = await gitLine(context, repoPath, "status", "--porcelain", "--untracked-files=no");
  if (changes !== "") {
    throw new Error(`Cannot update ${repoPath}: it has local changes to tracked files:\n${changes}`);
  }
  await fetchBase(context);
  await git(context, repoPath, "merge", "--ff-only", `${remote}/${baseBranch}`);
}

export function createGit(options: GitOptions): Git {
  const context: Context = {
    ...options,
    repoPath: resolve(options.repoPath),
    run: options.run ?? runCommand,
  };
  const { repoPath, remote, baseBranch } = context;

  return {
    fetch: () => fetchBase(context),
    remoteSha: (branch) => remoteSha(context, branch),
    baseSha: () =>
      gitLine(context, repoPath, "rev-parse", "--verify", `refs/remotes/${remote}/${baseBranch}`),
    checkoutAt: (dir, branch, sha) => checkoutAt(context, resolve(dir), branch, sha),
    headSha: (dir) => headSha(context, dir),
    commitCount: (dir, fromSha, toSha) => commitCount(context, dir, fromSha, toSha),
    commitSubjects: (dir, fromSha, toSha) => commitSubjects(context, dir, fromSha, toSha),
    fileAt: (dir, sha, path) => fileAt(context, dir, sha, path),
    changedFiles: (dir, sinceSha) => changedFiles(context, dir, sinceSha),
    discard: (dir) => resetAndClean(context, dir),
    commitAll: (dir, message) => commitAll(context, dir, message),
    push: (dir, branch) => push(context, dir, branch),
    updateMain: () => updateMain(context),
  };
}
