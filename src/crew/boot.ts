import { join } from "node:path";
import { SqliteOmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import { killOrphanAgent } from "../tools/agent.ts";
import { acquireDriverLock } from "../tools/driver-lock.ts";

export type Crew = {
  journal: SqliteOmegaDurableTaskJournalStore;
  /** Closes the journal, then gives up the lock. */
  release(): void;
};

/** The one way to start driving a state folder: lock it, stop what a dead crew left, open the journal. */
export async function bootCrew(stateDir: string): Promise<Crew> {
  const lock = acquireDriverLock(stateDir);
  try {
    await killOrphanAgent(stateDir);
    const journal = await SqliteOmegaDurableTaskJournalStore.open(join(stateDir, "journal.sqlite"));
    return {
      journal,
      release() {
        journal.close();
        lock.release();
      },
    };
  } catch (error) {
    lock.release();
    throw error;
  }
}
