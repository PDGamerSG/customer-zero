// One crew process for the kill test: `crew-child.ts <config.json>`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { bootCrew } from "../../src/crew/boot.ts";
import { createCrewAgents } from "../../src/crew/omega-agents.ts";
import type { CrewDeps, CrewLimits, CrewTarget } from "../../src/crew/types.ts";
import { runWorkItem } from "../../src/crew/work-item-task.ts";
import type { Customer } from "../../src/customers.ts";
import { openLedger } from "../../src/ledger.ts";
import { createRunLog } from "../../src/runlog.ts";
import type { WorkItem } from "../../src/target.ts";
import { createAgent } from "../../src/tools/agent.ts";
import { createGit } from "../../src/tools/git.ts";
import { createTargetCommand } from "../../src/tools/target-command.ts";
import { createFakeGitHub } from "../fakes/fake-github.ts";
import { FIXED_FILE, renderAll } from "../fakes/fake-render.ts";
import { createFakeSonar } from "../fakes/fake-sonar.ts";

export type ChildConfig = {
  stateDir: string;
  logDir: string;
  runId: string;
  ledgerPath: string;
  repoPath: string;
  remotePath: string;
  target: CrewTarget;
  limits: CrewLimits;
  customers: Customer[];
  item: WorkItem;
};

const config = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")) as ChildConfig;
const { stateDir, item, target } = config;

function remoteHead(branch: string): string | null {
  const args = ["-C", config.remotePath, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`];
  return execFileSync("git", args, { encoding: "utf8" }).trim() || null;
}

const { journal, release } = await bootCrew(stateDir);
const log = createRunLog(config.logDir, config.runId);
log.event(existsSync(log.path) ? "run-resume" : "run-start", {});
const ledger = openLedger(config.ledgerPath);

const sonar = createFakeSonar();
sonar.gates = [{ status: "OK", analysedSha: () => remoteHead(`customer-zero/${item.id}`) }];

const deps: CrewDeps = {
  target,
  limits: config.limits,
  customers: config.customers,
  stateDir,
  runAs: createCrewAgents(
    createAgent({ command: [process.execPath, "test/fixtures/fake-agent.ts"], stateDir }),
    join(stateDir, "omega-trace", `${config.runId}.json`),
    (error) => console.error(String(error)),
  ),
  git: createGit({ repoPath: config.repoPath, remote: "origin", baseBranch: target.baseBranch, links: [] }),
  github: createFakeGitHub(remoteHead),
  sonar,
  async render(input) {
    const broken = !readFileSync(join(input.dir, FIXED_FILE), "utf8").includes("finished");
    return renderAll({ broken }, input);
  },
  runTargetCommand: createTargetCommand({ nodeBinary: target.nodeBinary }),
  log,
  ledger,
  sleep: (ms) => sleep(ms),
  now: () => new Date(),
};

try {
  process.stdout.write(`${JSON.stringify(await runWorkItem(deps, journal, item))}\n`);
} finally {
  ledger.close();
  release();
}
