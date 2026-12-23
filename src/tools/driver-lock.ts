import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type DriverLock = { release(): void };

export class DriverLockedError extends Error {
  override name = "DriverLockedError";
}

const SQLITE_BUSY = 5;

/** One crew per state folder. The OS drops the lock when its process dies, even on kill -9. */
export function acquireDriverLock(stateDir: string): DriverLock {
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, "driver.lock.sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
  } catch (cause) {
    db.close();
    if ((cause as { errcode?: number }).errcode !== SQLITE_BUSY) throw cause;
    throw new DriverLockedError(`Another driver is running: ${path} is locked`, { cause });
  }
  return {
    release() {
      if (db.isOpen) db.close();
    },
  };
}
