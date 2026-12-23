// Starts the night driver and starts it again when it dies:
// `node src/supervise.ts [--plug-after <minutes>] [--plug-step fix] [--plug-fallback <minutes>] [--restart-wait <seconds>] -- <driver options>`
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sleepUnlessAborted, superviseCli } from "./ops/supervisor.ts";

process.exitCode = await superviseCli(process.argv.slice(2), {
  driverScript: join(import.meta.dirname, "night.ts"),
  // The working folder, the folder that contains the project, and the temp folder.
  roots: [process.cwd(), join(import.meta.dirname, "..", ".."), tmpdir()],
  platform: process.platform,
  pid: process.pid,
  spawn,
  signals: process,
  now: Date.now,
  sleep: sleepUnlessAborted,
  say: (message) => process.stderr.write(`supervisor: ${message}\n`),
});
