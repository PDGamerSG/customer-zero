import { delimiter, dirname, isAbsolute } from "node:path";
import { runCommand } from "./command.ts";

export type TargetCommandOptions = {
  nodeBinary: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
};

const PASSED_ON = ["HOME", "USER", "LANG", "TMPDIR", "PATH"];
const OUTPUT_TAIL_CHARS = 20_000;

function commandEnv(nodeBinary: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(PASSED_ON.flatMap((name) => (env[name] ? [[name, env[name]]] : [])));
  if (isAbsolute(nodeBinary)) {
    kept["PATH"] = [dirname(nodeBinary), kept["PATH"]].filter(Boolean).join(delimiter);
  }
  return { ...kept, CI: "1", NO_COLOR: "1" };
}

/** Runs a command of our own config file in a checkout of the target. */
export function createTargetCommand({ nodeBinary, env = process.env, timeoutMs }: TargetCommandOptions) {
  const childEnv = commandEnv(nodeBinary, env);
  return async (dir: string, command: string): Promise<{ code: number | null; output: string }> => {
    const options = { cwd: dir, env: childEnv, timeoutMs };
    const { code, stdout, stderr, timedOut } = await runCommand("/bin/sh", ["-c", command], options);
    const output = `${stdout}${stderr}`.slice(-OUTPUT_TAIL_CHARS);
    return { code: timedOut ? null : code, output };
  };
}
