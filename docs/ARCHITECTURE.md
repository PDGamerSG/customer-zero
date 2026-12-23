# Architecture

## The roles

| Role | Job | Done by | File |
| --- | --- | --- | --- |
| Postmaster | Lists the emails, customers and languages for the night | Plain code | `src/crew/postmaster.ts` |
| Sender | Renders them | Plain code | `src/crew/sender.ts` |
| Inspector | Checks that every value came out whole | Plain code | `src/crew/inspector.ts` |
| Judge | Decides if a finding is a real defect, and names the line that causes it | Omega agent, Tirion as its model | `src/crew/judge.ts` |
| Builder | Writes a test that fails, then the fix | Omega agent, Tirion as its model | `src/crew/builder.ts` |
| Gatekeeper | Runs the tests again, opens the pull request, waits for SonarQube, sends failures back | Plain code | `src/crew/gatekeeper.ts`, `src/crew/gate.ts` |
| Reporter | Sums up the morning report in three lines. Plain code writes the rest from the log | Omega agent, Tirion as its model | `src/crew/reporter.ts` |

Every handoff between roles is a line in the run log, also when the Gatekeeper sends work back to the Builder.

## The parts

```mermaid
flowchart LR
  sup["Supervisor<br/>src/supervise.ts"] -->|starts, restarts| night["Night driver<br/>src/night.ts"]
  night --> crew["Crew<br/>src/crew"]
  crew --> adapter["Adapter<br/>adapters/documenso"]
  adapter --> app["Clone of the app<br/>targets/*.json"]
  crew --> omega[("Omega journal<br/>.state")]
  crew --> tirion["Tirion<br/>scripts/run-tirion.sh"]
  crew --> gh["Fork on GitHub"]
  gh --> sonar["SonarQube Cloud"]
  crew -->|reads the gate| sonar
  crew --> log[("Run log<br/>runs/")]
  log --> report["Morning report<br/>src/report.ts"]
```

Sources: `src/supervise.ts`, `src/night.ts`, `src/crew/night-setup.ts`, `src/tools/`.

The crew holds no SonarQube token. It reads public results, so it cannot change an issue or the gate. Tirion starts with an emptied environment and never sees a GitHub or SonarQube token.

## One work item, step by step

```mermaid
sequenceDiagram
  participant O as Omega task
  participant T as Tirion
  participant G as GitHub fork
  participant S as SonarQube
  O->>T: judge: is it a real defect?
  O->>T: prove: write a test that fails
  O->>T: fix: change the code
  O->>O: verify: test passes, ordinary email unchanged
  O->>G: publish: push and open a pull request
  O->>S: gate: read the result for this commit
  S-->>O: refused
  O->>T: repair, then verify and push again
  S-->>O: passed
  O->>G: merge
```

Sources: `src/crew/work-item-task.ts`, `src/crew/verify.ts`, `src/crew/gate.ts`.

Each item is one durable Omega task. Its seven steps are judge, prove, fix, verify, publish, gate and merge. Omega saves the result of each finished step in a journal on disk.

## What a restart does

The supervisor starts the driver again when it dies. The driver takes over the unfinished task: finished steps return their saved result and are logged as `step-skipped-already-done`. The step that was cut runs again from a clean checkout, so a half-written file is never kept. `test/kill.test.ts` kills a real process in the middle of a fix and checks this, and `npm run plug-test` shows it.

Sources: `src/ops/supervisor.ts`, `src/crew/work-item-task.ts`, `src/tools/driver-lock.ts`, `test/kill.test.ts`.

## The website

`site/` is a static React site. The night viewer reads a run log in the browser and counts from it with the same code that writes the morning report (`src/report.ts`). [render.yaml](../render.yaml) describes the hosting.
