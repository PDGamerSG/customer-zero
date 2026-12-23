// How far the one pass of a `--once` run has come, so that a restart goes on with it.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeJson } from "./queue.ts";

/** The pairs of the pass's render, for the `queue-empty` line at its end. */
export type PairCounts = { open: number; settled: number };

type Saved = {
  /** The items worked on in this pass. */
  tried: string[];
  /** How many of them count against `--max-items`. */
  counted: number;
  /** Set once the pass has filled the queue. */
  pairs: PairCounts | null;
  done: boolean;
};

export type PassRecord = {
  read(): Readonly<Saved>;
  /** Writing down the same item again changes nothing. */
  tried(id: string, counts: boolean): void;
  queued(pairs: PairCounts): void;
  end(): void;
};

const fileOf = (stateDir: string): string => join(stateDir, "pass.json");

/** A record belongs to one run. */
export function dropPassRecord(stateDir: string): void {
  rmSync(fileOf(stateDir), { force: true });
}

export function openPassRecord(stateDir: string): PassRecord {
  const path = fileOf(stateDir);
  let saved: Saved = existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as Saved)
    : { tried: [], counted: 0, pairs: null, done: false };
  const save = (changes: Partial<Saved>): void => {
    const next = { ...saved, ...changes };
    writeJson(path, next);
    saved = next;
  };
  return {
    read: () => saved,
    tried(id, counts) {
      if (saved.tried.includes(id)) return;
      save({ tried: [...saved.tried, id], counted: saved.counted + (counts ? 1 : 0) });
    },
    queued: (pairs) => save({ pairs }),
    end: () => save({ done: true }),
  };
}
