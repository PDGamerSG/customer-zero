import { spawn, type ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";

export type CommandOptions = { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number };
export type CommandResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean };

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
/** Both streams together; a result cut short would be read as a whole one, so more is an error. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const STDERR_TAIL_CHARS = 2000;

/** The child leads its own process group, so this reaches what it started too. */
function killGroup(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // The group is already gone.
    child.kill("SIGKILL");
  }
}

export function runCommand(file: string, args: string[], options: CommandOptions): Promise<CommandResult> {
  const { cwd, env, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let size = 0;
    let timedOut = false;
    let overflowed = false;

    const stop = () => {
      killGroup(child);
      // A process that left the group may still hold the pipes open.
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const collect = (stream: Readable): Buffer[] => {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_OUTPUT_BYTES) {
          chunks.push(chunk);
          return;
        }
        overflowed = true;
        stop();
      });
      return chunks;
    };
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (overflowed) {
        reject(new Error(`${file} wrote more than ${MAX_OUTPUT_BYTES} bytes of output`));
        return;
      }
      const text = (chunks: Buffer[]) => Buffer.concat(chunks).toString("utf8");
      resolve({ code, stdout: text(stdout), stderr: text(stderr), timedOut });
    });
  });
}

export type CommandRunner = typeof runCommand;

export async function mustRun(
  runner: CommandRunner,
  file: string,
  args: string[],
  options: CommandOptions,
): Promise<CommandResult> {
  const result = await runner(file, args, options);
  if (result.code === 0 && !result.timedOut) return result;
  const how = result.timedOut ? "timed out" : "failed";
  const tail = result.stderr.trim().slice(-STDERR_TAIL_CHARS);
  throw new Error(`${file} ${how} with exit code ${result.code}: ${tail}`);
}
