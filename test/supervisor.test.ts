import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readNightEvents, readRun, runningStep } from "../src/ops/run-files.ts";
import {
  checkedPaths,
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
import type { LoggedEvent } from "../src/runlog.ts";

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
  const runDir = (runId: string) => join(paths.runsDir, runId);
  const journalOf = (runId: string) => join(runDir(runId), "supervisor.jsonl");
  mkdirSync(paths.stateDir, { recursive: true });
  mkdirSync(runDir(RUN_ID), { recursive: true });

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
      const run = { runId: RUN_ID, pid: 1, startedAt: new Date(START).toISOString(), status: "running", ...fields };
      writeFileSync(join(paths.stateDir, "run.json"), JSON.stringify(run));
    },
    log(kind: string, data: object = {}, runId = RUN_ID) {
      seq += 1;
      const line = { ts: new Date(now).toISOString(), runId, seq, kind, data };
      mkdirSync(runDir(runId), { recursive: true });
      appendFileSync(join(runDir(runId), "night.jsonl"), `${JSON.stringify(line)}\n`);
    },
    step(kind: "step-start" | "step-done", stepId = "fix", itemId = "item-1") {
      world.log(kind, { itemId, stepId, epochId: "e1" });
    },
    journal: (runId = RUN_ID) => linesOf(journalOf(runId)),
    journalPath: journalOf(RUN_ID),
    kinds: (runId = RUN_ID) => world.journal(runId).map((line) => line.kind),
    pulled: () => world.journal().filter(({ kind }) => kind === "plug-pulled"),
    supervisor() {
      const options = { ...parseOptions([]), ...overrides };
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
    world.at(3 * SEC, () => driver.end({ code: 0 }));
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.equal(world.drivers.length, 1);
  assert.deepEqual(world.kinds(), ["driver-start", "plug-off", "driver-exit"]);
  const [start, , exit] = world.journal();
  assert.deepEqual([start?.["pid"], start?.["restart"]], [100, 0]);
  assert.deepEqual([exit?.["code"], exit?.["signal"]], [0, null]);
});

test("a crashed driver is started again after the wait", async () => {
  const world = createWorld({ restartWaitSec: 7 });
  world.onStart = (driver, index) => {
    world.writeRun();
    driver.end(index === 0 ? { code: 1 } : { code: 0 });
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.waits, [7 * SEC]);
  assert.equal(world.kinds().filter((kind) => kind === "plug-off").length, 1);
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
  world.onStart = (driver) => {
    world.writeRun();
    driver.end({ signal: "SIGSEGV" });
  };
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
    const supervisor = world.supervisor();
    world.onStart = (driver) => {
      world.writeRun();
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
  assert.deepEqual(world.waits, []);
  assert.deepEqual(world.said, ["pulling the plug on pid 100 during step fix; the driver starts again at once"]);
  const [, planned, pulled] = world.journal();
  assert.equal(Date.parse(pulled?.ts ?? "") - START, 2 * MIN);
  assert.deepEqual(planned?.["options"], { plugAfterMin: 2, plugStep: "fix", plugFallbackMin: 40, restartWaitSec: 30 });
  assert.deepEqual(
    [pulled?.["pid"], pulled?.["itemId"], pulled?.["stepId"], pulled?.["runningForSec"], pulled?.["fallback"]],
    [100, "item-1", "fix", 115, false],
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
  const pulled = world.pulled();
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
  world.onStart = (driver) => {
    world.log("verdict");
    world.at(2 * MIN, () => driver.end({ code: 0 }));
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.kinds(), ["driver-start", "plug-planned", "driver-exit"]);
  assert.deepEqual(world.drivers[0]?.kills, []);
});

test("writes nothing for a night whose log does not grow", async () => {
  const world = createWorld({ plugAfterMin: 0 });
  world.writeRun({ status: "done" });
  world.log("run-end");
  world.onStart = (driver) => world.at(3 * SEC, () => driver.end({ code: 0 }));
  assert.equal(await world.supervisor().run(), 0);
  assert.equal(existsSync(world.journalPath), false);
});

test("leaves the folder of an old night alone and writes into the new one", async () => {
  const world = createWorld();
  world.writeRun({ runId: "old" });
  world.log("run-end", {}, "old");
  world.onStart = (driver) => {
    world.at(3 * SEC, () => world.writeRun());
    world.at(5 * SEC, () => driver.end({ code: 0 }));
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(readdirSync(join(world.paths.runsDir, "old")), ["night.jsonl"]);
  assert.deepEqual(world.kinds(), ["driver-start", "plug-off", "driver-exit"]);
});

test("a new supervisor takes an unfinished night once the driver resumes it", async () => {
  const world = createWorld({ plugAfterMin: 0 });
  world.writeRun();
  world.step("step-start");
  world.onStart = (driver) => {
    world.at(3 * SEC, () => world.log("run-resume"));
    world.at(4 * SEC, () => world.step("step-start", "fix", "item-2"));
    world.at(MIN, () => driver.end({ code: 0 }));
    if (world.drivers.length > 1) driver.end({ code: 0 });
  };
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.kinds().slice(0, 3), ["driver-start", "plug-planned", "plug-pulled"]);
  assert.equal(world.pulled()[0]?.["itemId"], "item-2");
});

test("writes nothing into the run of a driver that holds the lock", async () => {
  const world = createWorld();
  world.onStart = (driver) => {
    world.writeRun();
    driver.end({ code: 75 });
  };
  assert.equal(await world.supervisor().run(), 75);
  assert.equal(existsSync(world.journalPath), false);
});

test("a failed fix is not the running step once another item is judged", async () => {
  const world = createPlugWorld(1);
  world.at(30 * SEC, () => world.step("step-start", "judge", "item-2"));
  assert.equal(await world.supervisor().run(), 0);
  assert.deepEqual(world.drivers[0]?.kills, []);
});

test("takes whatever step is running after the fallback time", async () => {
  const world = createWorld({ plugAfterMin: 1, plugFallbackMin: 2 });
  world.onStart = (driver, index) => {
    if (index > 0) return driver.end({ code: 0 });
    world.writeRun();
    world.at(5 * SEC, () => world.step("step-start", "judge"));
  };
  assert.equal(await world.supervisor().run(), 0);
  const [pulled] = world.pulled();
  assert.deepEqual([pulled?.["stepId"], pulled?.["fallback"]], ["judge", true]);
  assert.equal(Date.parse(pulled?.ts ?? "") - START, 3 * MIN);
});

test("a fix that comes before the fallback time is taken without it", async () => {
  const world = createPlugWorld(1);
  world.at(30 * SEC, () => world.step("step-start", "judge"));
  world.at(2 * MIN, () => world.step("step-start", "fix", "item-2"));
  assert.equal(await world.supervisor().run(), 0);
  const [pulled] = world.pulled();
  assert.deepEqual([pulled?.["stepId"], pulled?.["fallback"], pulled?.["runningForSec"]], ["fix", false, 20]);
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
  const log = join(world.paths.runsDir, RUN_ID, "night.jsonl");
  writeFileSync(log, "not an event\n");
  world.onStart = (driver) => {
    appendFileSync(log, "nor this\n");
    world.at(3 * SEC, () => driver.end({ code: 0 }));
  };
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
  for (const extra of ["", ',"pid":"x","status":7,"finished":true,"more":{}']) {
    writeFileSync(path, `{"runId":"a","startedAt":5${extra}}`);
    assert.deepEqual(readRun(path), { runId: "a", startedAtMs: 5 });
  }
  assert.throws(() => readRun(root), /EISDIR/);
  assert.throws(() => readNightEvents(root), /EISDIR/);
});

test("only the newest step runs, until it is done or cut off", () => {
  const data = { itemId: "i", stepId: "fix", epochId: "e" };
  const event = (kind: string, fields: object = data) =>
    ({ ts: new Date(START).toISOString(), kind, data: fields }) as unknown as LoggedEvent;
  const fix = event("step-start");
  for (const kind of ["step-done", "parked", "crew-error", "run-end", "run-resume"]) {
    assert.equal(runningStep([fix, event(kind)]), null, kind);
  }
  const judge = event("step-start", { itemId: "j", stepId: "judge", epochId: "e" });
  assert.equal(runningStep([fix, judge])?.stepId, "judge");
  assert.equal(runningStep([fix, judge, event("step-done", { itemId: "j", stepId: "judge", epochId: "e" })]), null);
  assert.equal(runningStep([fix, event("step-done", { ...data, epochId: "older" })])?.stepId, "fix");
});

test("parses its own options and leaves the rest to the driver", () => {
  const usual = { plugAfterMin: null, plugStep: "fix", plugFallbackMin: 40, restartWaitSec: 30, driverArgs: [] };
  assert.deepEqual(parseOptions([]), usual);
  const own = ["--plug-after", "90", "--plug-step", "judge", "--plug-fallback", "0", "--restart-wait", "5"];
  assert.deepEqual(parseOptions([...own, "--", "--state", "s", "--x"]), {
    plugAfterMin: 90,
    plugStep: "judge",
    plugFallbackMin: 0,
    restartWaitSec: 5,
    driverArgs: ["--state", "s", "--x"],
  });
  for (const bad of [["--plug-after", "soon"], ["--plug-fallback", "x"], ["--restart-wait", ""], ["--restart-wait=-1"], ["--odd"], ["odd"]]) {
    assert.throws(() => parseOptions(bad), bad.join(" "));
  }
  assert.deepEqual(pathsOf([]), { stateDir: ".state", runsDir: "runs" });
  assert.deepEqual(pathsOf(["--state", "a", "--runs=b"]), { stateDir: "a", runsDir: "b" });
});

const quietHost = (said: string[]): Host => ({
  driverScript: "",
  roots: [tmpdir()],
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

test("gives the real paths of folders inside the roots", () => {
  const paths = { stateDir: join(root, "a"), runsDir: join(root, "b") };
  const real = realpathSync(root);
  assert.deepEqual(checkedPaths(paths, [tmpdir()]), { stateDir: join(real, "a"), runsDir: join(real, "b") });
});

for (const name of ["--state", "--runs"]) {
  test(`a ${name} folder outside the roots ends the program before the driver starts`, async () => {
    const said: string[] = [];
    const host = { ...quietHost(said), spawn: () => assert.fail("nothing may be started") };
    assert.equal(await superviseCli(["--", name, "/etc/night"], host), 2);
    assert.match(said[0] ?? "", /outside the allowed folders/);
  });
}

test("the program itself refuses a folder outside its roots", async () => {
  const argv = ["src/supervise.ts", "--", "--state", "/etc/night"];
  const child = spawn(process.execPath, argv, { cwd: projectDir, stdio: "ignore" });
  assert.equal(await new Promise((resolve) => child.once("close", resolve)), 2);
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
  assert.deepEqual(calls, [["/usr/bin/caffeinate", "-dims", "-w", "42"]]);
  assert.equal(said.length, 1);
});

test("a sleep ends early when aborted, and passes on other errors", async () => {
  const abort = new AbortController();
  const slept = sleepUnlessAborted(60_000, abort.signal);
  abort.abort();
  await slept;
  await assert.rejects(sleepUnlessAborted(1, {} as AbortSignal));
});

/** True when a process group has this id, so the process with it leads one. */
function hasGroup(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

test("a killed driver is started again and the night is written down", { timeout: 60_000 }, async () => {
  const paths = { stateDir: join(root, "real", "state"), runsDir: join(root, "real", "runs") };
  const args = ["--state", paths.stateDir, "--runs", paths.runsDir];
  const children: Driver[] = [];
  const leaders: boolean[] = [];
  after(() => children.forEach((child) => child.kill("SIGKILL")));
  const supervisor = createSupervisor(
    { ...parseOptions(["--plug-after", "0", "--", ...args]), restartWaitSec: 0 },
    paths,
    {
      spawnDriver() {
        const child = spawnDriver(spawn, join(projectDir, "test/fixtures/night-child.ts"), args, assert.fail);
        children.push(child);
        leaders.push(hasGroup(child.pid as number));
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
  assert.ok(Date.parse(lines[4]?.ts ?? "") >= Date.parse(lines[2]?.ts ?? ""));
  assert.deepEqual(leaders, [true, true]);
  assert.ok(!readFileSync(join(paths.runsDir, "real-night", "supervisor.jsonl"), "utf8").includes(root));
});
