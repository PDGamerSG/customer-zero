import { readFileSync, writeFileSync } from "node:fs";
import { agent, createOmega, FileTraceSink, messageToText } from "@future-agi/omega-core";
import type { HandoffRequest, ModelProvider, TraceSink } from "@future-agi/omega-core";
import type { Agent, AgentRequest, AgentResult } from "../tools/agent.ts";

export type Role = "judge" | "builder" | "reporter";
export type RoleTurn = { result: AgentResult; handoff: HandoffRequest | null; traceId: string };
/** Reads from a finished turn whom it hands the work to. */
export type NextAgent = (result: AgentResult) => HandoffRequest | undefined;
/** One run of an Omega agent. The prompt is the text in `request.promptFile`. */
export type RunAs = (role: Role, request: AgentRequest, next?: NextAgent) => Promise<RoleTurn>;

const MODEL = "tirion";
/** Omega asks again, and pays again, when a turn has no text. */
const NO_TEXT = "(no text)";

function crewAgent(id: Role, name: string, handoffs: Role[] = []) {
  // The instructions stand before the task's prompt, so they must not add to it or take from it.
  const instructions = `You are the ${name}. Do the task below as it is written, and nothing more.`;
  return agent({ id, name, instructions, model: MODEL, tools: [], learning: false, handoffs });
}

const AGENTS = [
  crewAgent("judge", "Judge", ["builder", "reporter"]),
  crewAgent("builder", "Builder"),
  crewAgent("reporter", "Reporter"),
];

/** A trace that cannot be written is reported once and does not fail the run. */
function traceTo(file: string, onError: (error: unknown) => void): TraceSink {
  const sink = new FileTraceSink(file);
  let reported = false;
  return {
    record: (event) =>
      sink.record(event).catch((error: unknown) => {
        if (!reported) onError(error);
        reported = true;
      }),
  };
}

/** The model behind an agent: one call of the agent tool, whose result is added to `turns`. */
function toolModel(tool: Agent, request: AgentRequest, next: NextAgent, turns: AgentResult[]): ModelProvider {
  return {
    id: MODEL,
    supports: ["text"],
    async generate({ messages }) {
      writeFileSync(request.promptFile, messages.map((message) => messageToText(message)).join("\n\n"));
      const result = await tool.run(request);
      turns.push(result);
      const { finalText, costUsd } = result;
      const handoff = next(result);
      return {
        content: finalText.trim() === "" ? NO_TEXT : finalText,
        ...(costUsd !== null && { usage: { costUsd } }),
        ...(handoff && { handoff }),
      };
    },
  };
}

/** Every model turn of the crew is a run of an Omega agent, and the model behind it is the agent tool. */
export function createCrewAgents(tool: Agent, traceFile: string, onTraceError: (error: unknown) => void): RunAs {
  const trace = traceTo(traceFile, onTraceError);
  return async (role, request, next = () => undefined) => {
    const turns: AgentResult[] = [];
    const prompt = readFileSync(request.promptFile, "utf8");
    const providers = [toolModel(tool, request, next, turns)];
    // Omega must not retry a failed call: that would be a second run of the agent tool.
    const app = createOmega({ providers, agents: AGENTS, trace, modelRetry: false });
    // No handoff is routed: the next durable step carries it out.
    const output = await app.run(role, prompt, { maxHandoffs: 0 });
    const [result] = turns;
    if (!result) throw new Error(`Omega ran no turn for ${role}`);
    return { result, handoff: output.handoff ?? null, traceId: output.traceId };
  };
}
