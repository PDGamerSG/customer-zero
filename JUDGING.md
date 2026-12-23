# Judge guide

Each scoring area, where to look, and what you should see. Commands run from the repository root after `npm ci --ignore-scripts`. You need Node.js 22.18 or later. No keys, no Docker, no target app.

## Fastest path

| Time | What to do | What you should see |
| --- | --- | --- |
| 1 minute | Open the [night viewer](https://customer-zero.pallabdas.me/night.html) ([second address](https://customer-zero.onrender.com/night.html)) | 4 fixes merged, the planned kill at 14:31, and red crosses where SonarQube refused |
| 10 seconds | `npm run plug-test` | A crew is killed in the middle of a fix, starts again, and ends with `Finished steps that ran twice: 0` and `PASSED` |
| 5 seconds | `npm run recount -- runs/night-20261223-084731` | `All 5 checks passed.` |
| 2 minutes | Read the [morning report](runs/night-20261223-084731/report.md) | What was fixed, what needs a person, and what went wrong |

`plug-test` uses stand-ins for Tirion, GitHub and SonarQube. The kill, the processes and the saved steps are real.

## What an entry must have

| Requirement | Where |
| --- | --- |
| SonarQube gate passes on `main` | [SonarQube project](https://sonarcloud.io/project/overview?id=PDGamerSG_customer-zero) |
| 6 hours or more without a person | [night.jsonl](runs/night-20261223-084731/night.jsonl), 6 hours 15 minutes, first line 14:17:31 and last line 20:32:31 IST |
| Pull-the-plug test | Lines below, and `npm run plug-test` |
| Other AI tools listed | [README, Who wrote what](README.md#who-wrote-what) |

## The real kill, line by line

The supervisor's plan and the kill are in [supervisor.jsonl](runs/night-20261223-084731/supervisor.jsonl), written by the process that did it. The crew's side is in `night.jsonl`:

| Line | What happened |
| --- | --- |
| 1093 | The fix starts |
| 1095 | The crew is back, after `kill -9` at 14:31:32 IST |
| 1096, 1097 | Judge and prove are skipped, because they were finished |
| 1098 | The cut fix runs again |
| 1256, 1259 | SonarQube passes a commit, then the merge |
| 1228, 1234, 1235 | SonarQube refuses the same item twice, then it is parked for a person |

## Scoring areas

| Area | Evidence | Command or file | Expected result |
| --- | --- | --- | --- |
| Tirion and SonarQube, 25 | Tirion wrote the crew. The gate failed this project's own code first, and Tirion fixed it | [docs/tirion/sessions.md](docs/tirion/sessions.md), [docs/sonarqube.md](docs/sonarqube.md) | A session for each part, and five rules that SonarQube caught |
| Omega, 25 | Three agents with handoffs, and seven saved steps for each item | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), `npm run plug-test` | 0 finished steps ran twice |
| Working together, 20 | Omega agents hand every code change to Tirion, and nothing merges without a passed gate | `npm run recount -- runs/night-20261223-084731` | `0 of 4 merges have no passed gate before them: OK` |
| Refused by SonarQube, then repaired | Fork pull requests [9](https://github.com/PDGamerSG/documenso/pull/9) and [11](https://github.com/PDGamerSG/documenso/pull/11) were refused. After a repair of the crew, [15](https://github.com/PDGamerSG/documenso/pull/15) and [16](https://github.com/PDGamerSG/documenso/pull/16) passed | [README](README.md#sonarqube-said-no-and-the-crew-had-no-answer), [runs/followup](runs/followup) | Four merges in the follow-up runs, not counted in the night |
| Would a team leave it running, 20 | It stops and asks when unsure, and says what went wrong | [README, What went wrong](README.md#what-went-wrong) | 23 items left for a person, each with a reason |
| Tests | The suite holds a real kill test and a recount of every committed run | `npm test` | 0 fail |

## Known limits

The [README](README.md#known-limits) lists them. In short: one app so far, and the real work of the night took 49 of its 375 minutes.
