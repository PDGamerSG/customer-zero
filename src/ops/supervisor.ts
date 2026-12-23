import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { EventEmitter } from "node:events";
import { constants } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { openJournal, openSteps, readNightEvents, readRun, type Journal, type NightRun } from "./run-files.ts";

export type SupervisorOptions = {
  /** Null when no kill is planned. */
  plugAfterMin: number | null;
  plugStep: string;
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
export type Paths = { stateDir: string; runsDir: string };
export type Supervisor = {
  /** Resolves with the exit code of the supervisor. */
  run(): Promise<number>;
  stop(signal: NodeJS.Signals): void;
};
export type Spawn = (file: string, args: string[], options: SpawnOptions) => ChildProcess;
export type Host = {
  driverScript: string;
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
const PLUG_MIN_RUNNING_MS = 20_000;
const FINAL_CODES = [0, 2, 75];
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
      "restart-wait": { type: "string", default: "30" },
    },
  });
  const after = values["plug-after"];
  return {
    plugAfterMin: after === undefined ? null : amount("plug-after", after),
    plugStep: values["plug-step"],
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

export function createSupervisor(options: SupervisorOptions, paths: Paths, deps: SupervisorDeps): Supervisor {
  const runFile = join(paths.stateDir, "run.json");
  const nightLog = (runId: string) => join(paths.runsDir, runId, "night.jsonl");
  const stopping = new AbortController();
  let stopSignal: NodeJS.Signals | null = null;
  let driver: Driver | null = null;
  let journal: Journal | null = null;
  let journalRunId = "";
  /** Lines from before the run id was known. */
  const waiting: { ts: string; kind: string }[] = [];
  const before = readRun(runFile);
  /** A night that was over before this supervisor started. */
  const oldRunId = before?.finished ? before.runId : null;

  const entry = (kind: string, fields: object) => ({ ts: new Date(deps.now()).toISOString(), kind, ...fields });

  function record(kind: string, fields: object): void {
    if (journal) journal.add(entry(kind, fields));
    else waiting.push(entry(kind, fields));
  }

  /** The current run; on first sight of it, its journal is opened. */
  function look(): NightRun | null {
    const run = readRun(runFile);
    if (!run || run.runId === oldRunId) return null;
    if (run.runId === journalRunId) return run;
    journalRunId = run.runId;
    journal = openJournal(join(paths.runsDir, run.runId, "supervisor.jsonl"));
    for (const line of waiting.splice(0)) journal.add(line);
    if (options.plugAfterMin !== null && !journal.has("plug-planned")) record("plug-planned", { options });
    return run;
  }

  let complained = false;

  /** A log that cannot be read must not leave the night without a supervisor. */
  function nightEvents(runId: string) {
    try {
      return readNightEvents(nightLog(runId));
    } catch (error) {
      if (!complained) deps.say(`cannot look for the planned kill: ${String(error)}`);
      complained = true;
      return [];
    }
  }

  /** How far the night log went before this driver started; older steps died with their driver. */
  function logMark(): { runId: string; line: number } {
    const run = look();
    if (!run) return { runId: "", line: 0 };
    return { runId: run.runId, line: nightEvents(run.runId).at(-1)?.line ?? 0 };
  }

  function maybePlug(child: Driver, mark: { runId: string; line: number }): void {
    const run = look();
    const { plugAfterMin, plugStep } = options;
    if (plugAfterMin === null || !run || journal?.has("plug-pulled")) return;
    const now = deps.now();
    if (now - run.startedAtMs < plugAfterMin * 60_000) return;
    const after = mark.runId === run.runId ? mark.line : 0;
    const events = nightEvents(run.runId).filter((event) => event.line > after);
    const step = openSteps(events).find(
      ({ stepId, sinceMs }) => stepId === plugStep && now - sinceMs >= PLUG_MIN_RUNNING_MS,
    );
    if (!step) return;
    const { itemId, stepId, sinceMs } = step;
    // Written first: a supervisor that dies here must not pull a second time.
    record("plug-pulled", { pid: child.pid, itemId, stepId, runningForSec: Math.floor((now - sinceMs) / 1000) });
    child.kill("SIGKILL");
  }

  async function drive(restart: number): Promise<DriverExit> {
    const mark = logMark();
    const child = deps.spawnDriver();
    driver = child;
    record("driver-start", { pid: child.pid, restart });
    const over = new AbortController();
    let exit: DriverExit | undefined;
    const exited = child.exited.then((result) => {
      exit = result;
      over.abort();
    });
    while (!exit) {
      await Promise.race([exited, deps.sleep(POLL_MS, over.signal)]);
      if (!exit && !stopSignal) maybePlug(child, mark);
    }
    driver = null;
    look();
    record("driver-exit", { pid: child.pid, code: exit.code, signal: exit.signal });
    return exit;
  }

  const stoppedCode = (signal: NodeJS.Signals) => 128 + constants.signals[signal];

  return {
    async run() {
      for (let restart = 0; restart <= MAX_RESTARTS; restart += 1) {
        const { code } = await drive(restart);
        if (code !== null && (FINAL_CODES.includes(code) || stopSignal)) return code;
        if (!stopSignal && restart < MAX_RESTARTS) {
          deps.say(`the driver died, starting it again in ${options.restartWaitSec} seconds`);
          await deps.sleep(options.restartWaitSec * 1000, stopping.signal);
        }
        if (stopSignal) return stoppedCode(stopSignal);
      }
      record("gave-up", { restarts: MAX_RESTARTS });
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

/** The driver as a child that writes to the same terminal. */
export function spawnDriver(spawn: Spawn, script: string, args: string[], say: (message: string) => void): Driver {
  const child = spawn(process.execPath, [script, ...args], { stdio: "inherit" });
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
  const child = spawn("caffeinate", ["-dims", "-w", String(pid)], { stdio: "ignore" });
  child.once("error", (error) => say(`cannot keep the machine awake: ${error.message}`));
  child.unref();
}

/** The whole command line program; resolves with its exit code. */
export async function superviseCli(argv: string[], host: Host): Promise<number> {
  let options: SupervisorOptions;
  try {
    options = parseOptions(argv);
  } catch (error) {
    host.say((error as Error).message);
    return 2;
  }
  keepAwake(host);
  const supervisor = createSupervisor(options, pathsOf(options.driverArgs), {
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
