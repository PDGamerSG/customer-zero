import assert from "node:assert/strict";
import { test } from "node:test";
import { createSonar } from "../src/tools/sonar.ts";

const list = { pullRequests: [{ key: "12", commit: { sha: "abc" }, status: {} }] };
const gate = {
  projectStatus: {
    status: "ERROR",
    conditions: [
      { status: "ERROR", metricKey: "new_coverage", actualValue: "70.0", errorThreshold: "80" },
      { status: "OK", metricKey: "new_bugs" },
    ],
  },
};
const none = { status: "NONE", analysedSha: null, conditions: [] };

/** Answers each request with the next reply: a number is a bare status, an Error is thrown. */
function setUp(...replies: unknown[]) {
  const urls: string[] = [];
  const fake: typeof fetch = async (url, init) => {
    urls.push(String(url));
    assert.ok(init?.signal instanceof AbortSignal);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (typeof reply === "number") return new Response("", { status: reply });
    return new Response(typeof reply === "string" ? reply : JSON.stringify(reply));
  };
  return { sonar: createSonar({ projectKey: "o_k", fetch: fake }), urls };
}

test("reads the gate with the analysed commit, the commit first", async () => {
  const { sonar, urls } = setUp(list, gate);
  assert.deepEqual(await sonar.prGateStatus(12), {
    status: "ERROR",
    analysedSha: "abc",
    conditions: [
      { metric: "new_coverage", status: "ERROR", actual: "70.0", threshold: "80" },
      { metric: "new_bugs", status: "OK", actual: null, threshold: null },
    ],
  });
  assert.deepEqual(urls, [
    "https://sonarcloud.io/api/project_pull_requests/list?project=o_k",
    "https://sonarcloud.io/api/qualitygates/project_status?projectKey=o_k&pullRequest=12",
  ]);
});

test("gives NONE when there is no answer yet", async () => {
  const cases = [
    [404],
    [429],
    [503],
    [new TypeError("fetch failed")],
    ["<html>"],
    [{ pullRequests: [] }],
    [{}],
    [list, 404],
    [list, { projectStatus: { status: "WARN" } }],
    [list, {}],
  ];
  for (const replies of cases) {
    assert.deepEqual(await setUp(...replies).sonar.prGateStatus(12), none);
  }
});

test("throws on other client errors", async () => {
  await assert.rejects(setUp(401).sonar.prGateStatus(12), /answered 401/);
});

test("lists open issues with paths inside the project", async () => {
  const issue = { rule: "ts:S1", severity: "MAJOR", message: "m" };
  const { sonar, urls } = setUp({
    issues: [
      { ...issue, component: "o_k:src/a.ts", line: 3 },
      { ...issue, component: "plain" },
    ],
  });
  assert.deepEqual(await sonar.prIssues(12), [
    { ...issue, file: "src/a.ts", line: 3 },
    { ...issue, file: "plain", line: null },
  ]);
  assert.equal(
    urls[0],
    "https://sonarcloud.io/api/issues/search?componentKeys=o_k&pullRequest=12&resolved=false&ps=100",
  );
});

const measure = (metric: string, value: string, old = false) =>
  old ? { metric, period: { value } } : { metric, periods: [{ value }] };

test("lists the new lines and branches that no test runs, in both answer shapes", async () => {
  const tree = {
    components: [
      { key: "o_k:a.tsx", path: "a.tsx", measures: [measure("new_uncovered_conditions", "1")] },
      { key: "o_k:b.ts", path: "b.ts", measures: [measure("new_uncovered_lines", "1", true)] },
      { key: "o_k:c.ts", path: "c.ts", measures: [measure("new_uncovered_lines", "0")] },
      { key: "o_k:d.ts", path: "d.ts" },
    ],
  };
  const half = { line: 56, lineHits: 1, conditions: 2, coveredConditions: 1, isNew: true };
  const a = { sources: [half, { ...half, line: 57, isNew: false }, { line: 58, isNew: true }] };
  const b = { sources: [{ line: 4, lineHits: 0, isNew: true }] };
  const { sonar, urls } = setUp(tree, a, b);
  assert.deepEqual(await sonar.prUncovered(9), [
    {
      path: "a.tsx",
      lines: 0,
      conditions: 1,
      uncovered: [{ line: 56, lineHits: 1, conditions: 2, coveredConditions: 1 }],
    },
    { path: "b.ts", lines: 1, conditions: 0, uncovered: [{ line: 4, lineHits: 0, conditions: 0, coveredConditions: 0 }] },
  ]);
  assert.match(urls[0] ?? "", /component_tree\?component=o_k&pullRequest=9&qualifiers=FIL&metricKeys=new_uncovered/);
  assert.equal(urls[1], "https://sonarcloud.io/api/sources/lines?key=o_k%3Aa.tsx&pullRequest=9");
  assert.equal(urls.length, 3);
});

test("asks for at most five files, and gives an empty or failed answer as it is", async () => {
  const many = Array.from({ length: 7 }, (_, index) => ({
    key: `k${index}`,
    path: `p${index}`,
    measures: [measure("new_uncovered_lines", "1")],
  }));
  const { sonar, urls } = setUp({ components: many }, ...Array.from({ length: 5 }, () => ({ sources: [] })));
  assert.equal((await sonar.prUncovered(9)).length, 5);
  assert.equal(urls.length, 6);
  assert.deepEqual(await setUp({ components: [] }).sonar.prUncovered(9), []);
  await assert.rejects(setUp(503).sonar.prUncovered(9), /answered 503/);
});

test("never reports a failed issue search as no issues", async () => {
  await assert.rejects(setUp(503).sonar.prIssues(12), /answered 503/);
});
