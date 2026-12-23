import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { WorkItem } from "../target.ts";

/** An item id names folders, so nothing else is accepted from the file. */
const ITEM_ID = /^[0-9a-f]{16}$/;

type State = { inProgress: string | null; items: WorkItem[] };

export type Queue = {
  /** Replaces an item with the same id, unless it is the one in progress. */
  add(items: WorkItem[]): void;
  markStarted(id: string): void;
  /** The item stays queued, but nobody is working on it. */
  release(id: string): void;
  done(id: string): void;
  /** The item in progress, or null. */
  current(): WorkItem | null;
  /** The item in progress first. */
  all(): WorkItem[];
};

/** A reader sees the old file or the new one, never a part. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(value));
  renameSync(`${path}.tmp`, path);
}

function load(path: string): State {
  if (!existsSync(path)) return { inProgress: null, items: [] };
  const state = JSON.parse(readFileSync(path, "utf8")) as State;
  if (!state.items.every(({ id }) => ITEM_ID.test(id))) {
    throw new Error(`Queue file ${path} holds an item with a bad id`);
  }
  return state;
}

function merged(state: State, items: WorkItem[]): WorkItem[] {
  const byId = new Map(state.items.map((item) => [item.id, item]));
  for (const item of items) {
    if (item.id !== state.inProgress) byId.set(item.id, item);
  }
  return [...byId.values()];
}

export function createQueue(path: string): Queue {
  let state = load(path);
  const save = (next: State): void => {
    writeJson(path, next);
    state = next;
  };
  const current = (): WorkItem | null => state.items.find(({ id }) => id === state.inProgress) ?? null;
  const without = (id: string): string | null => (state.inProgress === id ? null : state.inProgress);

  return {
    add(items) {
      save({ ...state, items: merged(state, items) });
    },
    markStarted(id) {
      save({ ...state, inProgress: id });
    },
    release(id) {
      save({ ...state, inProgress: without(id) });
    },
    done(id) {
      save({ inProgress: without(id), items: state.items.filter((item) => item.id !== id) });
    },
    current,
    all() {
      const first = current();
      return first ? [first, ...state.items.filter((item) => item !== first)] : [...state.items];
    },
  };
}
