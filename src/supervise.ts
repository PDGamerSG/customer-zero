// Starts the night driver and starts it again when it dies:
// `node src/supervise.ts [--plug-after <minutes>] [--plug-step fix] [--restart-wait <seconds>] -- <driver options>`
import { spawn } from "node:child_process";
import { join } from "node:path";
import { sleepUnlessAborted, superviseCli } from "./ops/supervisor.ts";

process.exitCode = await superviseCli(process.argv.slice(2), {
  driverScript: join(import.meta.dirname, "night.ts"),
  platform: process.platform,
  pid: process.pid,
  spawn,
  signals: process,
  now: Date.now,
  sleep: sleepUnlessAborted,
  say: (message) => process.stderr.write(`supervisor: ${message}\n`),
});
