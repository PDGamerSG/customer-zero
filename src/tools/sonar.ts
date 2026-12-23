export type GateCondition = {
  metric: string;
  status: string;
  actual: string | null;
  threshold: string | null;
};
export type GateStatus = {
  status: "OK" | "ERROR" | "NONE";
  analysedSha: string | null;
  conditions: GateCondition[];
};
export type SonarIssue = {
  rule: string;
  severity: string;
  file: string;
  line: number | null;
  message: string;
};
export type UncoveredLine = { line: number; lineHits: number | null; conditions: number; coveredConditions: number };
/** A file with new code that no test runs: the counts, and the lines when SonarQube names them. */
export type UncoveredFile = { path: string; lines: number; conditions: number; uncovered: UncoveredLine[] };
export type Sonar = {
  prUncovered(pullRequest: number): Promise<UncoveredFile[]>;
  prGateStatus(pullRequest: number): Promise<GateStatus>;
  prIssues(pullRequest: number): Promise<SonarIssue[]>;
};
export type SonarOptions = { projectKey: string; baseUrl?: string; fetch?: typeof fetch };

type Context = { projectKey: string; baseUrl: string; fetch: typeof fetch };

type PullRequestList = { pullRequests?: { key: string; commit?: { sha?: string } }[] };
type ProjectStatus = {
  projectStatus?: {
    status?: string;
    conditions?: {
      status: string;
      metricKey: string;
      actualValue?: string;
      errorThreshold?: string;
    }[];
  };
};
type IssueSearch = {
  issues: { rule: string; severity: string; component: string; line?: number; message: string }[];
};

type Period = { value?: string };
type ComponentTree = {
  components: {
    key: string;
    path: string;
    measures?: { metric: string; periods?: Period[]; period?: Period }[];
  }[];
};
type SourceLines = {
  sources: { line: number; lineHits?: number; conditions?: number; coveredConditions?: number; isNew?: boolean }[];
};
type Component = ComponentTree["components"][number];

const MAX_UNCOVERED_FILES = 5;
const DEFAULT_BASE_URL = "https://sonarcloud.io";
const REQUEST_TIMEOUT_MS = 20_000;

/** No answer for now: not there yet, busy or unreachable. Asking again later may work. */
class Unavailable extends Error {}

async function getJson(context: Context, path: string, query: Record<string, string>): Promise<unknown> {
  const url = new URL(`${context.baseUrl}${path}`);
  url.search = new URLSearchParams(query).toString();
  let response: Response;
  let body: unknown;
  try {
    response = await context.fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    body = response.ok ? await response.json() : null;
  } catch (cause) {
    throw new Unavailable(`SonarQube request failed: ${url.pathname}`, { cause });
  }
  if (response.ok) return body;
  const message = `SonarQube answered ${response.status} for ${url.pathname}`;
  if (response.status === 404 || response.status === 429 || response.status >= 500) {
    throw new Unavailable(message);
  }
  throw new Error(message);
}

function noGate(): GateStatus {
  return { status: "NONE", analysedSha: null, conditions: [] };
}

async function readGate(context: Context, pullRequest: number): Promise<GateStatus> {
  const { projectKey } = context;
  // The commit is read first: an analysis landing between the two requests then shows an
  // old commit, never an old verdict under the new commit.
  const list = (await getJson(context, "/api/project_pull_requests/list", {
    project: projectKey,
  })) as PullRequestList;
  const entry = list.pullRequests?.find(({ key }) => key === String(pullRequest));
  if (!entry) return noGate();
  const answer = (await getJson(context, "/api/qualitygates/project_status", {
    projectKey,
    pullRequest: String(pullRequest),
  })) as ProjectStatus;
  const { status, conditions = [] } = answer.projectStatus ?? {};
  if (status !== "OK" && status !== "ERROR") return noGate();
  return {
    status,
    analysedSha: entry.commit?.sha ?? null,
    conditions: conditions.map((condition) => ({
      metric: condition.metricKey,
      status: condition.status,
      actual: condition.actualValue ?? null,
      threshold: condition.errorThreshold ?? null,
    })),
  };
}

async function prGateStatus(context: Context, pullRequest: number): Promise<GateStatus> {
  try {
    return await readGate(context, pullRequest);
  } catch (error) {
    if (error instanceof Unavailable) return noGate();
    throw error;
  }
}

/** Throws when there is no answer: an empty list would read as "no issues". */
async function prIssues(context: Context, pullRequest: number): Promise<SonarIssue[]> {
  const answer = (await getJson(context, "/api/issues/search", {
    componentKeys: context.projectKey,
    pullRequest: String(pullRequest),
    resolved: "false",
    ps: "100",
  })) as IssueSearch;
  const prefix = `${context.projectKey}:`;
  return answer.issues.map(({ rule, severity, component, line, message }) => ({
    rule,
    severity,
    file: component.startsWith(prefix) ? component.slice(prefix.length) : component,
    line: line ?? null,
    message,
  }));
}

function newMeasure({ measures = [] }: Component, metric: string): number {
  const found = measures.find((measure) => measure.metric === metric);
  return Number((found?.periods?.[0] ?? found?.period)?.value ?? 0);
}

/** The new lines of one file that no test runs, or runs on one side only. */
async function uncoveredLines(context: Context, key: string, pullRequest: number): Promise<UncoveredLine[]> {
  const answer = (await getJson(context, "/api/sources/lines", {
    key,
    pullRequest: String(pullRequest),
  })) as SourceLines;
  return answer.sources
    .filter(({ isNew }) => isNew === true)
    .map(({ line, lineHits, conditions = 0, coveredConditions = 0 }) => ({
      line,
      lineHits: lineHits ?? null,
      conditions,
      coveredConditions,
    }))
    .filter((one) => one.lineHits === 0 || one.coveredConditions < one.conditions);
}

async function prUncovered(context: Context, pullRequest: number): Promise<UncoveredFile[]> {
  const answer = (await getJson(context, "/api/measures/component_tree", {
    component: context.projectKey,
    pullRequest: String(pullRequest),
    qualifiers: "FIL",
    metricKeys: "new_uncovered_lines,new_uncovered_conditions",
    ps: "500",
  })) as ComponentTree;
  const files = answer.components
    .map((component) => ({
      key: component.key,
      path: component.path,
      lines: newMeasure(component, "new_uncovered_lines"),
      conditions: newMeasure(component, "new_uncovered_conditions"),
    }))
    .filter(({ lines, conditions }) => lines > 0 || conditions > 0)
    .slice(0, MAX_UNCOVERED_FILES);
  const found: UncoveredFile[] = [];
  for (const { key, ...file } of files) {
    found.push({ ...file, uncovered: await uncoveredLines(context, key, pullRequest) });
  }
  return found;
}

export function createSonar(options: SonarOptions): Sonar {
  const context: Context = {
    projectKey: options.projectKey,
    baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
    fetch: options.fetch ?? fetch,
  };
  return {
    prGateStatus: (pullRequest) => prGateStatus(context, pullRequest),
    prIssues: (pullRequest) => prIssues(context, pullRequest),
    prUncovered: (pullRequest) => prUncovered(context, pullRequest),
  };
}
