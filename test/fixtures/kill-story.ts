// Turns the run log of the kill scenario into the lines that `npm run plug-test` prints.
import type { LoggedEvent } from "../../src/runlog.ts";
import type { KillFacts } from "./kill-scenario.ts";

export const INTRO = "Pull-the-plug test, with stand-ins for Tirion, GitHub and SonarQube. No keys and no network.";

const STARTED = "started";
const SKIPPED = "already done, skipped";
const RUNS_AGAIN = "was cut, runs again from a clean copy";
/** Wide enough for the longest step name and a space. */
const STEP_WIDTH = 9;
const FIXED_FILE_AFTER = "finished edit\n";

type StepEvent = Extract<LoggedEvent, { kind: "step-start" | "step-done" | "step-skipped-already-done" }>;

function stepEvents(events: LoggedEvent[]): StepEvent[] {
  const kinds: string[] = ["step-start", "step-done", "step-skipped-already-done"];
  return events.filter((event): event is StepEvent => kinds.includes(event.kind));
}

/** What a step's line says after this event; `before` is what it said until now. */
function wordAfter({ kind, data }: StepEvent, before: string | undefined): string {
  if (kind === "step-skipped-already-done") return SKIPPED;
  if (kind === "step-start") return data["resumed"] === true ? RUNS_AGAIN : STARTED;
  return before === RUNS_AGAIN ? RUNS_AGAIN : "done";
}

/** One line for each step that one crew process touched, in the order of the log. */
export function stepLines(events: LoggedEvent[]): string[] {
  const words = new Map<string, string>();
  for (const event of stepEvents(events)) {
    const stepId = String(event.data["stepId"]);
    words.set(stepId, wordAfter(event, words.get(stepId)));
  }
  return [...words].map(([stepId, word]) => `     ${stepId.padEnd(STEP_WIDTH)}${word}`);
}

/** How many steps were started again after they had finished. */
function countRanTwice(events: LoggedEvent[]): number {
  const finished = new Set<string>();
  const again = new Set<string>();
  for (const { kind, data } of stepEvents(events)) {
    const stepId = String(data["stepId"]);
    if (kind === "step-done") finished.add(stepId);
    else if (kind === "step-start" && finished.has(stepId)) again.add(stepId);
  }
  return again.size;
}

export function startLine(pid: number): string {
  return `1. The crew starts (process ${pid}).`;
}

export function killLine(textAtKill: string): string {
  return `2. kill -9 while the fix is half written. The file says "${textAtKill.trim()}".`;
}

export function restartLine(pid: number): string {
  return `3. The crew starts again (process ${pid}).`;
}

/** The closing lines, with the two counts and whether the night passed. */
export function summaryOf({ events, pullRequests, finalFile }: KillFacts, seconds: number) {
  const ranTwice = countRanTwice(events);
  const merged = events.some(({ kind }) => kind === "pr-merged");
  const passed = ranTwice === 0 && pullRequests === 1 && merged && finalFile === FIXED_FILE_AFTER;
  const lines = [
    `Finished steps that ran twice: ${ranTwice}`,
    `Pull requests opened: ${pullRequests}`,
    `The file now says "${finalFile.trim()}".`,
    `${passed ? "PASSED" : "FAILED"} in ${seconds} seconds`,
  ];
  return { lines, ranTwice, pullRequests, passed };
}

/** The whole output of a night. The second process begins where the log says `run-resume`. */
export function tellStory(facts: KillFacts, seconds: number) {
  const { events, firstPid, secondPid, textAtKill } = facts;
  const resumed = events.findIndex(({ kind }) => kind === "run-resume");
  const cut = resumed === -1 ? events.length : resumed;
  const summary = summaryOf(facts, seconds);
  const lines = [
    INTRO,
    "",
    startLine(firstPid),
    ...stepLines(events.slice(0, cut)),
    killLine(textAtKill),
    restartLine(secondPid),
    ...stepLines(events.slice(cut)),
    "",
    ...summary.lines,
  ];
  return { ...summary, lines };
}
