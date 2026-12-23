import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { loadTargetConfig, type TargetConfig } from "../target.ts";
import type { CrewTarget } from "./types.ts";

const MAX_SLOTS = 4;
const DEFAULT_BRANCH_PREFIX = "customer-zero/";
const MAX_PREFIX_CHARS = 40;
const BRANCH_PREFIX = /^[a-z0-9][a-z0-9-]*\/$/;

export type LoadedTarget = {
  config: TargetConfig;
  crew: CrewTarget;
  remote: string;
  links: string[];
  sonarProjectKey: string;
  checkName: string;
  /** The message catalogue's path in the main clone. */
  catalogue: string | null;
};

type Fields = Record<string, unknown>;
/** Reads one key of an object in the target file, or fails naming it. */
type Reader = ReturnType<typeof createReader>;

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isPositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => isText(entry));
}

/** A path that stays inside the folder it is joined to. */
function isInner(value: unknown): value is string {
  return isText(value) && !isAbsolute(value) && !value.split(/[\\/]/).includes("..");
}

function isInnerList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => isInner(entry));
}

function createReader(data: Fields, path: string, prefix: string) {
  return function read<T>(key: string, is: (value: unknown) => value is T, what: string): T {
    const value = data[key];
    if (!is(value)) throw new Error(`Target file ${path}: "${prefix}${key}" must be ${what}`);
    return value;
  };
}

function text(read: Reader, key: string): string {
  return read(key, isText, "a non-empty string");
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isSlots(value: unknown): value is number {
  return Number.isInteger(value) && isPositive(value) && value <= MAX_SLOTS;
}

function isBranchPrefix(value: unknown): value is string {
  return isText(value) && value.length <= MAX_PREFIX_CHARS && BRANCH_PREFIX.test(value);
}

function branchPrefix(data: Fields, read: Reader, baseBranch: string): string {
  if (data["branchPrefix"] === undefined) return DEFAULT_BRANCH_PREFIX;
  const allowed = (value: unknown): value is string => isBranchPrefix(value) && value !== `${baseBranch}/`;
  const what = `lower-case letters, digits and hyphens (no hyphen first), then "/", at most ${MAX_PREFIX_CHARS} characters, not "${baseBranch}/"`;
  return read("branchPrefix", allowed, what);
}

function timing(read: Reader, path: string, key: string) {
  const data = read(key, isRecord, "an object");
  const inner = createReader(data, path, `crew.${key}.`);
  return {
    data,
    inner,
    pollMs: inner("pollMs", isPositive, "a positive number"),
    timeoutMs: inner("timeoutMs", isPositive, "a positive number"),
  };
}

function crewTarget(config: TargetConfig, data: Fields, path: string): CrewTarget {
  const read = createReader(data, path, "crew.");
  const gate = timing(read, path, "gate");
  const required = gate.inner("required", isBoolean, "true or false");
  const { pollMs, timeoutMs } = timing(read, path, "checks");
  const root = dirname(dirname(resolve(path)));
  const { name, forkRepo, baseBranch, nodeBinary, testCommand, langs } = config;
  return {
    name,
    forkRepo,
    baseBranch,
    branchPrefix: branchPrefix(data, read, baseBranch),
    nodeBinary,
    testCommand,
    langs,
    slotsDir: resolve(root, text(read, "slotsDir")),
    slots: read("slots", isSlots, `a whole number from 1 to ${MAX_SLOTS}`),
    testDir: read("testDir", isInner, "a path inside the target"),
    testFileCommand: text(read, "testFileCommand"),
    builderNotes: read("builderNotes", isTextList, "a list of strings"),
    protectedPaths: read("protectedPaths", isTextList, "a list of strings"),
    gate: {
      required,
      pollMs: gate.pollMs,
      timeoutMs: gate.timeoutMs,
    },
    checks: { pollMs, timeoutMs },
  };
}

export function loadCrewTarget(path: string, env: NodeJS.ProcessEnv = process.env): LoadedTarget {
  const config = loadTargetConfig(path, env);
  const file = JSON.parse(readFileSync(path, "utf8")) as Fields;
  const data = createReader(file, path, "")("crew", isRecord, "an object");
  const read = createReader(data, path, "crew.");
  const catalogue =
    data["catalogue"] === undefined || data["catalogue"] === null
      ? null
      : resolve(config.repoPath, read("catalogue", isInner, "a path inside the target, or null"));
  return {
    config,
    crew: crewTarget(config, data, path),
    remote: text(read, "remote"),
    links: read("links", isInnerList, "a list of paths inside the target"),
    sonarProjectKey: text(read, "sonarProjectKey"),
    checkName: text(read, "checkName"),
    catalogue,
  };
}
