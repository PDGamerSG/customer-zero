import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * The error for a render that failed, in our own words only: it reaches the run log and the
 * report. The adapter's words can hold hostile values, so they stay in the private folder.
 */
export async function renderFailure(
  stateDir: string,
  stderr: string,
  lineCount: number,
  missing: string | null = null,
): Promise<Error> {
  const folder = join(stateDir, "private");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await appendFile(join(folder, "render-errors.log"), `${stderr}\n`, { mode: 0o600 });
  const how = stderr.includes("Adapter timed out after") ? "timed out" : "failed";
  const what = [`the adapter wrote ${lineCount} lines`, ...(missing === null ? [] : [missing])];
  return new Error(`Rendering ${how}: ${what.join(", ")}; see private/render-errors.log`);
}
