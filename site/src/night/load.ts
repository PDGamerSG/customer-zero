// Fetches the published runs. A file the visitor opens never goes through here.
import { parseRunList, type RunEntry } from "./runs.ts";
import { readStory, type Story } from "./story.ts";

export type Fetcher = (path: string) => Promise<Response>;

export const LOAD_FAILED_TEXT = "The run log could not be loaded.";

async function textAt(fetcher: Fetcher, path: string): Promise<string | null> {
  try {
    const response = await fetcher(path);
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

/** A list that cannot be read is the same as no recorded night. */
export async function loadRunList(fetcher: Fetcher): Promise<RunEntry[]> {
  const text = await textAt(fetcher, "./data/runs.json");
  if (text === null) return [];
  try {
    return parseRunList(JSON.parse(text));
  } catch {
    return [];
  }
}

export type Loaded = { story: Story } | { error: "not-a-log" | "unreachable" };

export function storyFrom(text: string, supervisor = ""): Loaded {
  try {
    return { story: readStory(text, supervisor) };
  } catch {
    return { error: "not-a-log" };
  }
}

export async function loadRun(fetcher: Fetcher, run: RunEntry): Promise<Loaded> {
  const [text, supervisor] = await Promise.all([
    textAt(fetcher, run.path),
    run.supervisor ? textAt(fetcher, run.supervisor) : null,
  ]);
  return text === null ? { error: "unreachable" } : storyFrom(text, supervisor ?? "");
}
