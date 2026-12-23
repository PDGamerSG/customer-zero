import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { EventEmitter } from "node:events";
import { constants } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { pathInside } from "../safe-path.ts";
import { createRunWatch, type Opening, type Paths } from "./run-watch.ts";

export type SupervisorOptions = {
  /** Null when no kill is planned. */
  plugAfterMin: number | null;
  plugStep: string;
  /** How long to wait for `plugStep` before any step will do. */
  plugFallbackMin: number;
  restartWaitSec: number;
  driverArgs: string[];
};
export type DriverExit = { code: number | null; signal: NodeJS.Signals | null };
export type Driver = {
  pid: number | undefined;
  kill(signal: NodeJS.Signals): void;
  exited: Promise<DriverExit>;
};
export type Sleep = (ms: number, abort: AbortSignal) => Promise<void>;
export type SupervisorDeps = {
  spawnDriver(): Driver;
  now(): number;
  sleep: Sleep;
  say(message: string): void;
};
export type Supervisor = {
  /** Resolves with the exit code of the supervisor. */
  run(): Promise<number>;
  stop(signal: NodeJS.Signals): void;
};
export type Spawn = (file: string, args: string[], options: SpawnOptions) => ChildProcess;
export type Host = {
  driverScript: string;
  /** The folders that `--state` and `--runs` may lie in. */
  roots: string[];
  platform: NodeJS.Platform;
  pid: number;
  spawn: Spawn;
  signals: Pick<EventEmitter, "on" | "off">;
  now(): number;
  sleep: Sleep;
  say(message: string): void;
};

const MAX_RESTARTS = 20;
const POLL_MS = 1000;
const MIN_MS = 60_000;
const PLUG_MIN_RUNNING_MS = 20_000;
const LOCKED_CODE = 75;
const FINAL_CODES = [0, 2, LOCKED_CODE];
const STOP_SIGNALS = ["SIGTERM", "SIGINT"] as const;

function amount(name: string, text: string): number {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value) || value < 0) {
    throw new Error(`--${name} must be a number of zero or more`);
  }
  return value;
}

/** Everything after `--` belongs to the driver. */
export function parseOptions(argv: string[]): SupervisorOptions {
  const split = argv.indexOf("--");
  const own = split === -1 ? argv : argv.slice(0, split);
  const { values } = parseArgs({
    args: own,
    options: {
      "plug-after": { type: "string" },
      "plug-step": { type: "string", default: "fix" },
      "plug-fallback": { type: "string", default: "40" },
      "restart-wait": { type: "string", default: "30" },
    },
  });
  const after = values["plug-after"];
  return {
    plugAfterMin: after === undefined ? null : amount("plug-after", after),
    plugStep: values["plug-step"],
    plugFallbackMin: amount("plug-fallback", values["plug-fallback"]),
    restartWaitSec: amount("restart-wait", values["restart-wait"]),
    driverArgs: split === -1 ? [] : argv.slice(split + 1),
  };
}

/** The last value of `--name value` or `--name=value`. */
function driverValue(args: string[], name: string): string | undefined {
  let found: string | undefined;
  for (const [index, arg] of args.entries()) {
    if (arg === name) found = args[index + 1];
    else if (arg.startsWith(`${name}=`)) found = arg.slice(name.length + 1);
  }
  return found;
}

/** The folders the driver was told to use, or its usual ones. */
export function pathsOf(driverArgs: string[]): Paths {
  return {
    stateDir: driverValue(driverArgs, "--state") ?? ".state",
    runsDir: driverValue(driverArgs, "--runs") ?? "runs",
  };
}

/** The real paths of the two folders; throws for one outside the roots. */
export function checkedPaths({ stateDir, runsDir }: Paths, roots: string[]): Paths {
  return { stateDir: pathInside(stateDir, roots), runsDir: pathInside(runsDir, roots) };
}

/** What the journal of a run says about the planned kill. No driver argument: the file is published. */
function openingOf({ plugAfterMin, plugStep, plugFallbackMin, restartWaitSec }: SupervisorOptions): Opening {
  if (plugAfterMin === null) return { kind: "plug-off", fields: {} };
  return { kind: "plug-planned", fields: { options: { plugAfterMin, plugStep, plugFallbackMin, restartWaitSec } } };
}

export function createSupervisor(options: SupervisorOptions, paths: Paths, deps: SupervisorDeps): Supervisor {
  const watch = createRunWatch(paths, openingOf(options), deps);
  const stopping = new AbortController();
  let stopSignal: NodeJS.Signals | null = null;
  let driver: Driver | null = null;

  /** True when the planned kill was made now. */
  function maybePlug(child: Driver): boolean {
    const { plugAfterMin, plugStep, plugFallbackMin } = options;
    const startedAtMs = watch.startedAtMs();
    if (plugAfterMin === null || startedAtMs === null || watch.has("plug-pulled")) return false;
    const now = deps.now();
    const age = now - startedAtMs;
    if (age < plugAfterMin * MIN_MS) return false;
    const step = watch.runningStep();
    if (!step || now - step.sinceMs < PLUG_MIN_RUNNING_MS) return false;
    const fallback = step.stepId !== plugStep;
    if (fallback && age < (plugAfterMin + plugFallbackMin) * MIN_MS) return false;
    const { itemId, stepId, sinceMs } = step;
    const runningForSec = Math.floor((now - sinceMs) / 1000);
    // Written first: a supervisor that dies here must not pull a second time.
    watch.record("plug-pulled", { pid: child.pid, itemId, stepId, runningForSec, fallback });
    deps.say(`pulling the plug on pid ${child.pid} during step ${stepId}; the driver starts again at once`);
    child.kill("SIGKILL");
    return true;
  }

  async function drive(restart: number): Promise<DriverExit & { plugged: boolean }> {
    watch.beforeDriver();
    const child = deps.spawnDriver();
    driver = child;
    watch.record("driver-start", { pid: child.pid, restart });
    let plugged = false;
    const over = new AbortController();
    let exit: DriverExit | undefined;
    const exited = child.exited.then((result) => {
      exit = result;
      over.abort();
    });
    while (!exit) {
      await Promise.race([exited, deps.sleep(POLL_MS, over.signal)]);
      if (exit) break;
      watch.look();
      if (!stopSignal && maybePlug(child)) plugged = true;
    }
    driver = null;
    // A driver that found the lock taken has no run: what shows is another driver's.
    if (exit.code !== LOCKED_CODE) watch.look();
    watch.record("driver-exit", { pid: child.pid, code: exit.code, signal: exit.signal });
    return { ...exit, plugged };
  }

  const stoppedCode = (signal: NodeJS.Signals) => 128 + constants.signals[signal];

  return {
    async run() {
      for (let restart = 0; restart <= MAX_RESTARTS; restart += 1) {
        const { code, plugged } = await drive(restart);
        if (code !== null && (FINAL_CODES.includes(code) || stopSignal)) return code;
        // The wait is for crashes, not for the planned kill.
        if (!plugged && !stopSignal && restart < MAX_RESTARTS) {
          deps.say(`the driver died, starting it again in ${options.restartWaitSec} seconds`);
          await deps.sleep(options.restartWaitSec * 1000, stopping.signal);
        }
        if (stopSignal) return stoppedCode(stopSignal);
      }
      watch.record("gave-up", { restarts: MAX_RESTARTS });
      deps.say(`gave up after ${MAX_RESTARTS} restarts`);
      return 1;
    },
    stop(signal) {
      stopSignal = signal;
      stopping.abort();
      driver?.kill(signal);
    },
  };
}

export async function sleepUnlessAborted(ms: number, abort: AbortSignal): Promise<void> {
  try {
    await delay(ms, undefined, { signal: abort });
  } catch (error) {
    if (!abort.aborted) throw error;
  }
}

/**
 * The driver as a child that writes to the same terminal. It leads its own process group,
 * so a Ctrl-C reaches it once, from the supervisor.
 */
export function spawnDriver(spawn: Spawn, script: string, args: string[], say: (message: string) => void): Driver {
  const child = spawn(process.execPath, [script, ...args], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
  const exited = new Promise<DriverExit>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.on("error", (error) => {
      say(`driver: ${error.message}`);
      // Without a pid it never started, so no exit will follow.
      if (child.pid === undefined) resolve({ code: null, signal: null });
    });
  });
  const kill = (signal: NodeJS.Signals) => {
    child.kill(signal);
  };
  return { pid: child.pid, kill, exited };
}

/** On macOS, holds off sleep until the process `pid` is gone. */
export function keepAwake({ platform, pid, spawn, say }: Pick<Host, "platform" | "pid" | "spawn" | "say">): void {
  if (platform !== "darwin") return;
  const child = spawn("/usr/bin/caffeinate", ["-dims", "-w", String(pid)], { stdio: "ignore" });
  child.once("error", (error) => say(`cannot keep the machine awake: ${error.message}`));
  child.unref();
}

/** The whole command line program; resolves with its exit code. */
export async function superviseCli(argv: string[], host: Host): Promise<number> {
  let options: SupervisorOptions;
  let paths: Paths;
  try {
    options = parseOptions(argv);
    paths = checkedPaths(pathsOf(options.driverArgs), host.roots);
  } catch (error) {
    host.say((error as Error).message);
    return 2;
  }
  keepAwake(host);
  const supervisor = createSupervisor(options, paths, {
    spawnDriver: () => spawnDriver(host.spawn, host.driverScript, options.driverArgs, host.say),
    now: host.now,
    sleep: host.sleep,
    say: host.say,
  });
  const stop = (signal: NodeJS.Signals) => supervisor.stop(signal);
  for (const signal of STOP_SIGNALS) host.signals.on(signal, stop);
  try {
    return await supervisor.run();
  } finally {
    for (const signal of STOP_SIGNALS) host.signals.off(signal, stop);
  }
}
