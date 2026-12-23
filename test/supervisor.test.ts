import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openSteps, readNightEvents, readRun } from "../src/ops/run-files.ts";
import {
  createSupervisor,
  keepAwake,
  parseOptions,
  pathsOf,
  sleepUnlessAborted,
  spawnDriver,
  superviseCli,
  type Driver,
  type DriverExit,
  type Host,
  type SupervisorOptions,
} from "../src/ops/supervisor.ts";

const root = mkdtempSync(join(tmpdir(), "supervisor-"));
after(() => rmSync(root, { recursive: true, force: true }));
const projectDir = join(import.meta.dirname, "..");

const START = Date.parse("2026-12-22T22:00:00.000Z");
const RUN_ID = "night-1";
const SEC = 1000;
const MIN = 60 * SEC;

type Line = { ts: string; kind: string; [field: string]: unknown };
type FakeDriver = Driver & { kills: NodeJS.Signals[]; end(exit: Partial<DriverExit>): void };

const linesOf = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.startsWith('{"') && line.endsWith("}"))
    .map((line) => JSON.parse(line) as Line);

let worlds = 0;

/** A clock that only sleeping moves, and drivers that end when the test says so. */
function createWorld(overrides: Partial<SupervisorOptions> = {}) {
  worlds += 1;
  const paths = { stateDir: join(root, `${worlds}`, "state"), runsDir: join(root, `${worlds}`, "runs") };
  const runDir = join(paths.runsDir, RUN_ID);
  mkdirSync(paths.stateDir, { recursive: true });
  mkdirSync(runDir, { recursive: true });

  let now = START;
  let seq = 0;
  const timers: { at: number; run: () => void }[] = [];
  const drivers: FakeDriver[] = [];
  const said: string[] = [];
  const waits: number[] = [];

  const world = {
    paths,
    drivers,
    said,
    waits,
    /** What each new driver does, given how many came before it. */
    onStart: (_driver: FakeDriver, _index: number) => {},
    elapsed: () => now - START,
    at(ms: number, run: () => void) {
      timers.push({ at: START + ms, run });
    },
    writeRun(fields: object = {}) {
      const run = { runId: RUN_ID, startedAt: new Date(START).toISOString(), finished: false, ...fields };
      writeFileSync(join(paths.stateDir, "run.json"), JSON.stringify(run));
    },
    log(kind: string, data: object) {
      seq += 1;
      const line = { ts: new Date(now).toISOString(), runId: RUN_ID, seq, kind, data };
      appendFileSync(join(runDir, "night.jsonl"), `${JSON.stringify(line)}\n`);
    },
    step(kind: "step-start" | "step-done", stepId = "fix", itemId = "item-1") {
      world.log(kind, { itemId, stepId, epochId: "e1" });
    },
    journal: () => linesOf(join(runDir, "supervisor.jsonl")),
    journalPath: join(runDir, "supervisor.jsonl"),
    kinds: () => world.journal().map((line) => line.kind),
    supervisor() {
      const options = { plugAfterMin: null, plugStep: "fix", restartWaitSec: 30, driverArgs: [], ...overrides };
      return createSupervisor(options, paths, {
        spawnDriver() {
          let finish: (exit: DriverExit) => void = () => {};
          const driver: FakeDriver = {
            pid: 100 + drivers.length,
            kills: [],
            exited: new Promise((resolve) => (finish = resolve)),
            end: (exit) => finish({ code: null, signal: null, ...exit }),
            kill(signal) {
              driver.kills.push(signal);
              driver.end({ signal });
            },
          };
          drivers.push(driver);
          world.onStart(driver, drivers.length - 1);
          return driver;
        },
        now: () => now,
        async sleep(ms) {
          if (ms !== SEC) waits.push(ms);
          now += ms;
          assert.ok(now - START < 100 * MIN, "the supervisor never ended");
          for (const timer of timers.filter(({ at }) => at <= now)) {
            timers.splice(timers.indexOf(timer), 1);
            timer.run();
          }
        },
        say: (message) => said.push(message),
      });
    },
  };
  return world;
}

/** A night whose first driver runs a fix from the fifth second on. */
function createPlugWorld(plugAfterMin = 2) {
  const world = createWorld({ plugAfterMin });
  world.onStart = (driver, index) => {
    if (index > 0) return driver.end({ code: 0 });
    world.writeRun();
    world.at(5 * SEC, () => world.step("step-start"));
    world.at(10 * MIN, () => driver.end({ code: 0 }));
  };
  return world;
}

test("a driver that ends the night is not started again", async () => {
  const world = createWorld();
  world.onStart = (driver) => {
    world.writeRun();
    world.at(3 * SEC, () => {
      world.writeRun({ finished: true });
      driver.end({ code: 0 });
    });
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.equal(world.drivers.length, 1);
  assert.deepEqual(world.kinds(), ["driver-start", "driver-exit"]);
  const [start, exit] = world.journal();
  assert.deepEqual([start?.["pid"], start?.["restart"]], [100, 0]);
  assert.deepEqual([exit?.["code"], exit?.["signal"]], [0, null]);
});

test("a crashed driver is started again after the wait", async () => {
  const world = createWorld({ restartWaitSec: 7 });
  world.writeRun();
  world.onStart = (driver, index) => driver.end(index === 0 ? { code: 1 } : { code: 0 });
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.waits, [7 * SEC]);
  assert.deepEqual(world.journal().filter(({ kind }) => kind === "driver-start").map((line) => line["restart"]), [0, 1]);
});

for (const code of [2, 75]) {
  test(`exit code ${code} stops the supervisor with the same code`, async () => {
    const world = createWorld();
    world.onStart = (driver) => driver.end({ code });
    assert.equal(await world.supervisor().run(), code);
    assert.equal(world.drivers.length, 1);
  });
}

test("gives up after 20 restarts", async () => {
  const world = createWorld({ restartWaitSec: 1 });
  world.writeRun();
  world.onStart = (driver) => driver.end({ signal: "SIGSEGV" });
  assert.equal(await world.supervisor().run(), 1);
  assert.equal(world.drivers.length, 21);
  assert.equal(world.journal().at(-1)?.kind, "gave-up");
  assert.match(world.said.at(-1) ?? "", /gave up after 20 restarts/);
});

for (const [label, exit, expected] of [
  ["its own exit code", { code: 0 }, 0],
  ["a failure code", { code: 1 }, 1],
  ["the signal", { signal: "SIGTERM" }, 143],
] as const) {
  test(`SIGTERM is passed on, and a driver ending with ${label} is not restarted`, async () => {
    const world = createWorld();
    world.writeRun();
    const supervisor = world.supervisor();
    world.onStart = (driver) => {
      driver.kill = (signal) => {
        driver.kills.push(signal);
        world.at(world.elapsed() + 3 * SEC, () => driver.end(exit));
      };
      world.at(5 * SEC, () => supervisor.stop("SIGTERM"));
    };
    assert.equal(await supervisor.run(), expected);
    assert.equal(world.drivers.length, 1);
    assert.deepEqual(world.drivers[0]?.kills, ["SIGTERM"]);
    assert.equal(world.kinds().at(-1), "driver-exit");
  });
}

test("a signal during the restart wait ends the supervisor", async () => {
  const world = createWorld();
  const supervisor = world.supervisor();
  world.onStart = (driver) => {
    driver.end({ code: 1 });
    world.at(10 * SEC, () => supervisor.stop("SIGINT"));
  };
  assert.equal(await supervisor.run(), 130);
  assert.equal(world.drivers.length, 1);
});

test("pulls the plug only once the run is old enough", async () => {
  const world = createPlugWorld();
  world.at(2 * MIN - SEC, () => assert.deepEqual(world.drivers[0]?.kills, []));
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.drivers[0]?.kills, ["SIGKILL"]);
  assert.deepEqual(world.kinds(), [
    "driver-start",
    "plug-planned",
    "plug-pulled",
    "driver-exit",
    "driver-start",
    "driver-exit",
  ]);
  const [, planned, pulled] = world.journal();
  assert.equal(Date.parse(pulled?.ts ?? "") - START, 2 * MIN);
  assert.deepEqual(planned?.["options"], { plugAfterMin: 2, plugStep: "fix", restartWaitSec: 30, driverArgs: [] });
  assert.deepEqual(
    [pulled?.["pid"], pulled?.["itemId"], pulled?.["stepId"], pulled?.["runningForSec"]],
    [100, "item-1", "fix", 115],
  );
});

test("waits until the step has run for 20 seconds", async () => {
  const world = createPlugWorld(0);
  assert.equal(await world.supervisor().run(), 0);
  assert.equal(world.journal().find(({ kind }) => kind === "plug-pulled")?.["runningForSec"], 20);
});

test("does not pull the plug when the step ended in the meantime, and takes a later one", async () => {
  const world = createPlugWorld(1);
  world.at(30 * SEC, () => world.step("step-done"));
  world.at(3 * MIN, () => world.step("step-start", "prove"));
  world.at(4 * MIN, () => world.step("step-start", "fix", "item-2"));
  assert.equal(await world.supervisor().run(), 0);
  const pulled = world.journal().filter(({ kind }) => kind === "plug-pulled");
  assert.deepEqual(pulled.map((line) => [line["itemId"], line["runningForSec"]]), [["item-2", 20]]);
});

test("a restarted supervisor does not pull the plug again in the same run", async () => {
  const world = createPlugWorld();
  assert.equal(await world.supervisor().run(), 0);
  appendFileSync(world.journalPath, '{"ts":"cut');
  world.onStart = (driver) => {
    world.step("step-start");
    world.at(world.elapsed() + MIN, () => driver.end({ code: 0 }));
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.drivers.at(-1)?.kills, []);
  assert.equal(world.kinds().filter((kind) => kind === "plug-planned").length, 1);
  assert.equal(world.kinds().filter((kind) => kind === "plug-pulled").length, 1);
});

test("a step left open by a dead driver is not a running one", async () => {
  const world = createWorld({ plugAfterMin: 0 });
  world.writeRun();
  world.step("step-start");
  world.onStart = (driver) => world.at(2 * MIN, () => driver.end({ code: 0 }));
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.drivers[0]?.kills, []);
});

test("leaves the log of an earlier, finished night alone", async () => {
  const world = createWorld({ plugAfterMin: 0 });
  world.writeRun({ finished: true });
  world.onStart = (driver) => driver.end({ code: 0 });
  assert.equal(await world.supervisor().run(), 0);
  assert.throws(() => world.journal(), /ENOENT/);
});

test("goes on when the night log cannot be read", async () => {
  const world = createWorld({ plugAfterMin: 0 });
  world.onStart = (driver) => {
    world.writeRun();
    writeFileSync(join(world.paths.runsDir, RUN_ID, "night.jsonl"), "not an event\n");
    world.at(3 * SEC, () => driver.end({ code: 0 }));
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.match(world.said[0] ?? "", /cannot look for the planned kill/);
});

test("a night log broken before the start is reported once", async () => {
  const world = createWorld({ plugAfterMin: 0 });
  world.writeRun();
  writeFileSync(join(world.paths.runsDir, RUN_ID, "night.jsonl"), "not an event\n");
  world.onStart = (driver) => world.at(3 * SEC, () => driver.end({ code: 0 }));
  assert.equal(await world.supervisor().run(), 0);
  assert.equal(world.said.length, 1);
});

test("reads run.json only when it can be used", () => {
  const path = join(root, "run.json");
  assert.equal(readRun(path), null);
  for (const text of [
    '{"runId":',
    "null",
    '{"runId":"..","startedAt":0}',
    '{"runId":"a/b","startedAt":0}',
    '{"runId":"a","startedAt":"soon"}',
  ]) {
    writeFileSync(path, text);
    assert.equal(readRun(path), null, text);
  }
  writeFileSync(path, '{"runId":"a","startedAt":5,"finished":false}');
  assert.deepEqual(readRun(path), { runId: "a", startedAtMs: 5, finished: false });
  assert.throws(() => readRun(root), /EISDIR/);
  assert.throws(() => readNightEvents(root), /EISDIR/);
});

test("a parked item has no running step", () => {
  const path = join(root, "parked.jsonl");
  const line = (seq: number, kind: string) =>
    JSON.stringify({ ts: new Date(START).toISOString(), runId: "r", seq, kind, data: { itemId: "i", stepId: "fix" } });
  writeFileSync(path, `${line(1, "step-start")}\n${line(2, "parked")}\n`);
  assert.deepEqual(openSteps(readNightEvents(path)), []);
});

test("parses its own options and leaves the rest to the driver", () => {
  assert.deepEqual(parseOptions([]), { plugAfterMin: null, plugStep: "fix", restartWaitSec: 30, driverArgs: [] });
  const argv = ["--plug-after", "90", "--plug-step", "judge", "--restart-wait", "5", "--", "--state", "s", "--x"];
  assert.deepEqual(parseOptions(argv), {
    plugAfterMin: 90,
    plugStep: "judge",
    restartWaitSec: 5,
    driverArgs: ["--state", "s", "--x"],
  });
  for (const bad of [["--plug-after", "soon"], ["--restart-wait", ""], ["--restart-wait=-1"], ["--odd"], ["odd"]]) {
    assert.throws(() => parseOptions(bad), bad.join(" "));
  }
  assert.deepEqual(pathsOf([]), { stateDir: ".state", runsDir: "runs" });
  assert.deepEqual(pathsOf(["--state", "a", "--runs=b"]), { stateDir: "a", runsDir: "b" });
});

const quietHost = (said: string[]): Host => ({
  driverScript: "",
  platform: "linux",
  pid: process.pid,
  spawn,
  signals: new EventEmitter(),
  now: Date.now,
  sleep: sleepUnlessAborted,
  say: (message) => said.push(message),
});

test("the command line program runs the driver and stops listening for signals", async () => {
  const driverScript = join(root, "exit-2.js");
  writeFileSync(driverScript, "process.exit(2);\n");
  const host = { ...quietHost([]), driverScript };
  const argv = ["--", "--state", join(root, "cli"), "--runs", join(root, "cli-runs")];
  assert.equal(await superviseCli(argv, host), 2);
  assert.equal((host.signals as EventEmitter).listenerCount("SIGTERM"), 0);
});

test("a wrong option of the supervisor ends it with 2", async () => {
  const child = spawn(process.execPath, ["src/supervise.ts", "--odd"], { cwd: projectDir, stdio: "pipe" });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const code = await new Promise((resolve) => child.once("close", resolve));
  assert.equal(code, 2);
  assert.match(stderr, /supervisor: .*--odd/);
});

test("says so when the driver cannot be started", async () => {
  const said: string[] = [];
  const missing = (_file: string, args: string[]) => spawn("no-such-program-here", args);
  const driver = spawnDriver(missing, "night.ts", [], (message) => said.push(message));
  assert.deepEqual(await driver.exited, { code: null, signal: null });
  assert.match(said[0] ?? "", /ENOENT/);
});

test("keeps a Mac awake, and says once when it cannot", async () => {
  const calls: string[][] = [];
  const said: string[] = [];
  const missing: Host["spawn"] = (file, args, options) => {
    calls.push([file, ...args]);
    return spawn("no-such-program-here", args, options);
  };
  keepAwake({ platform: "linux", pid: 42, spawn: missing, say: (message) => said.push(message) });
  assert.deepEqual(calls, []);
  await new Promise<void>((resolve) => {
    const say = (message: string) => {
      said.push(message);
      resolve();
    };
    keepAwake({ platform: "darwin", pid: 42, spawn: missing, say });
  });
  assert.deepEqual(calls, [["caffeinate", "-dims", "-w", "42"]]);
  assert.equal(said.length, 1);
});

test("a sleep ends early when aborted, and passes on other errors", async () => {
  const abort = new AbortController();
  const slept = sleepUnlessAborted(60_000, abort.signal);
  abort.abort();
  await slept;
  await assert.rejects(sleepUnlessAborted(1, {} as AbortSignal));
});

test("a killed driver is started again and the night is written down", { timeout: 60_000 }, async () => {
  const paths = { stateDir: join(root, "real", "state"), runsDir: join(root, "real", "runs") };
  const args = ["--state", paths.stateDir, "--runs", paths.runsDir];
  const children: Driver[] = [];
  after(() => children.forEach((child) => child.kill("SIGKILL")));
  const supervisor = createSupervisor(
    { plugAfterMin: 0, plugStep: "fix", restartWaitSec: 0, driverArgs: args },
    paths,
    {
      spawnDriver() {
        const child = spawnDriver(spawn, join(projectDir, "test/fixtures/night-child.ts"), args, assert.fail);
        children.push(child);
        return child;
      },
      // A minute ahead, so the fix has run long enough as soon as it starts.
      now: () => Date.now() + MIN,
      sleep: sleepUnlessAborted,
      say: () => {},
    },
  );
  assert.equal(await supervisor.run(), 0);
  const lines = linesOf(join(paths.runsDir, "real-night", "supervisor.jsonl"));
  assert.deepEqual(
    lines.map(({ kind }) => kind),
    ["driver-start", "plug-planned", "plug-pulled", "driver-exit", "driver-start", "driver-exit"],
  );
  assert.deepEqual([lines[3]?.["signal"], lines[5]?.["code"]], ["SIGKILL", 0]);
});
