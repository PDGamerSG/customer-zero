import type { GateStatus, Sonar, SonarIssue } from "../../src/tools/sonar.ts";
import { nextAnswer } from "./queue.ts";

export type FakeGate = {
  status: GateStatus["status"];
  /** A function is asked at answer time, for example for "the current head". */
  analysedSha?: string | null | ((pullRequest: number) => string | null);
  conditions?: GateStatus["conditions"];
};

export type FakeSonar = Sonar & {
  calls: Record<keyof Sonar, number>;
  gates: FakeGate[];
  issues: SonarIssue[];
};

export function createFakeSonar(): FakeSonar {
  const calls: Record<keyof Sonar, number> = { prGateStatus: 0, prIssues: 0 };
  const fake: FakeSonar = {
    calls,
    gates: [{ status: "NONE" }],
    issues: [],
    async prGateStatus(pullRequest) {
      calls.prGateStatus += 1;
      const { status, analysedSha = null, conditions = [] } = nextAnswer(fake.gates);
      const sha = typeof analysedSha === "function" ? analysedSha(pullRequest) : analysedSha;
      return { status, analysedSha: sha, conditions };
    },
    async prIssues() {
      calls.prIssues += 1;
      return [...fake.issues];
    },
  };
  return fake;
}
