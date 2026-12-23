import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { acquireDriverLock, DriverLockedError } from "../src/tools/driver-lock.ts";

const dir = mkdtempSync(join(tmpdir(), "driver-lock-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("is refused while held and free after release", () => {
  const stateDir = join(dir, "nested");
  const lock = acquireDriverLock(stateDir);
  assert.throws(() => acquireDriverLock(stateDir), DriverLockedError);
  lock.release();
  lock.release();
  acquireDriverLock(stateDir).release();
});

test("is free again once the process holding it is killed", async (context) => {
  const script = join(dir, "holder.mjs");
  const module = new URL("../src/tools/driver-lock.ts", import.meta.url).href;
  writeFileSync(
    script,
    `import { acquireDriverLock } from ${JSON.stringify(module)};
const lock = acquireDriverLock(process.argv[2]);
process.stdout.write("held");
setInterval(() => lock, 1000);
`,
  );
  const stateDir = join(dir, "killed");
  const holder = spawn(process.execPath, [script, stateDir], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  context.after(() => holder.kill("SIGKILL"));
  await once(holder.stdout, "data");
  assert.throws(() => acquireDriverLock(stateDir), /Another driver is running/);

  const exited = once(holder, "exit");
  holder.kill("SIGKILL");
  await exited;
  acquireDriverLock(stateDir).release();
});

test("passes on an error that is not a held lock", () => {
  const stateDir = join(dir, "broken");
  mkdirSync(stateDir);
  writeFileSync(join(stateDir, "driver.lock.sqlite"), "not a database ".repeat(100));
  assert.throws(
    () => acquireDriverLock(stateDir),
    (error) => !(error instanceof DriverLockedError),
  );
});
