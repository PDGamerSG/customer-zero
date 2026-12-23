// `npm run plug-test`: the kill test, told while it runs.
import { runKillScenario } from "./fixtures/kill-scenario.ts";
import { INTRO, summaryOf } from "./fixtures/kill-story.ts";

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

async function main(): Promise<number> {
  const began = Date.now();
  const seconds = () => Math.round((Date.now() - began) / 1000);
  print(`${INTRO}\n`);
  try {
    const facts = await runKillScenario({ onStep: print });
    const { lines, passed } = summaryOf(facts, seconds());
    print(`\n${lines.join("\n")}`);
    return passed ? 0 : 1;
  } catch (error) {
    print(`\n${(error as Error).message}\nFAILED in ${seconds()} seconds`);
    return 1;
  }
}

process.exitCode = await main();
