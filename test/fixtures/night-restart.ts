// A night on the fakes. Run as a program, it dies by kill -9 while the agent judges an item.
import assert from "node:assert/strict";
import { join } from "node:path";
import { parseNightOptions } from "../../src/crew/night-options.ts";
import { drive, type Setup, type Tools } from "../../src/crew/night-setup.ts";
import { loadCrewTarget } from "../../src/crew/target-config.ts";
import { createNightCrew, LANGS } from "../fakes/fake-night.ts";

const targetFile = join(import.meta.dirname, "../../targets/documenso.json");
const ignore = () => undefined;

export type RestartConfig = {
  dir: string;
  args: string[];
  /** Extra text a case shows, for more items. */
  extra: Record<string, string>;
};

export function setUpNight({ dir, args, extra }: RestartConfig) {
  const made = createNightCrew();
  made.full.extra = extra;
  const argv = ["--target", targetFile, "--state", join(dir, "state"), "--runs", join(dir, "runs"), ...args];
  const options = parseNightOptions(argv);
  assert.ok(options !== "help");
  const loaded = loadCrewTarget(targetFile, {});
  const { deps } = made.crew;
  const setup: Setup = {
    options,
    loaded: { ...loaded, config: { ...loaded.config, langs: LANGS }, crew: deps.target, catalogue: null },
    customers: deps.customers,
    limits: deps.limits,
  };
  const { git, github, sonar, render, runTargetCommand, sleep, now } = deps;
  const tools: Tools = {
    agent: made.crew.agent,
    git,
    github,
    sonar,
    render,
    runTargetCommand,
    sleep,
    now,
    renderPass: made.renderPass,
  };
  const stop = { stopped: () => false, signal: ignore, onSignal: ignore };
  const run = () => drive(setup, tools, { out: ignore, err: ignore }, stop);
  return { ...made, run };
}

/** Arguments: the config as JSON, and the number of the judge call during which to die. */
async function main([config = "", killAt = ""]: string[]): Promise<void> {
  const night = setUpNight(JSON.parse(config) as RestartConfig);
  const { judge } = night.crew.scripts;
  let calls = 0;
  night.crew.scripts.judge = (request) => {
    calls += 1;
    if (calls === Number(killAt)) process.kill(process.pid, "SIGKILL");
    return judge(request);
  };
  await night.run();
}

if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2));
