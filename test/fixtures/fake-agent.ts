// Stands for the agent program: `fake-agent.ts <cwd> <promptFile>`, run by the real agent runner.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { FIXED_FILE } from "../fakes/fake-render.ts";

const SLOW_MS = 60_000;

const [cwd = "", promptFile = ""] = process.argv.slice(2);
const step = basename(promptFile).split("-")[0];

function write(file: string, text: string): void {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
}

async function fix(): Promise<void> {
  write(FIXED_FILE, "half edit\n");
  const flag = process.env["FAKE_AGENT_SLOW_FLAG"];
  if (flag && existsSync(flag)) await sleep(SLOW_MS);
  write(FIXED_FILE, "finished edit\n");
}

if (step === "judge") {
  const ruling = { verdict: "real-defect", file: FIXED_FILE, line: 1, reason: "No fallback." };
  write("customer-zero-verdict.json", JSON.stringify(ruling));
} else if (step === "prove") {
  const [, testFile] = /new file, `([^`]+)`/.exec(readFileSync(promptFile, "utf8")) ?? [];
  if (!testFile) throw new Error("The prompt names no test file");
  write(testFile, "// the greeting has a name\n");
} else {
  await fix();
}

const result = { session_id: `session-${step}`, usage: { session: { estimated_usd_micros: 100_000 } } };
writeFileSync(join(process.env["TIRION_RUN_DIR"] ?? "", "result.json"), JSON.stringify(result));
