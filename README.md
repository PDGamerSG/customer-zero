# Customer Zero

**A night crew that reads your app's emails before your customers do, and fixes the code behind the broken ones.**

A contract lands in your inbox:

> **Lucas Smith** on behalf of "Acme Legal" has invited you to sign

Nobody at Acme Legal is called Lucas Smith. He is a sample name in an email template of [documenso](https://github.com/documenso/documenso), an open-source signing app with 16,000 stars. When the sender's account has no name, the email uses his. The crew found this, wrote a test that fails, fixed the template and merged the fix into our fork after SonarQube passed it: [pull request 7](https://github.com/PDGamerSG/documenso/pull/7).

Customer Zero is for teams whose app sends signing, billing or invite emails. It renders every email for ten invented customers in four languages, finds the ones where a value did not come out whole, fixes the code, and proves the fix. It never sends an email.

[See the night in your browser](https://customer-zero.onrender.com/night.html) · [Website](https://customer-zero.onrender.com) · [Morning report](runs/night-20261223-084731/report.md) · [Run log](runs/night-20261223-084731/night.jsonl) · [Plan, committed before the start](runs/PLAN.md) · [SonarQube](https://sonarcloud.io/project/overview?id=PDGamerSG_customer-zero) · [The crew's pull requests](https://github.com/PDGamerSG/documenso/pulls?q=is%3Apr)

## Five minutes for judges

Node 22.18 or later. No keys, no Docker, no target app.

```bash
npm ci --ignore-scripts
npm run plug-test                                  # kills a crew in the middle of a fix and starts it again
npm run recount -- runs/night-20261223-084731      # counts the night again from its log
npm test
```

`plug-test` uses stand-ins for Tirion, GitHub and SonarQube. The real kill is in the night's log:

| In `night.jsonl` | Line |
|---|---|
| The fix starts | 1093 |
| The crew is back, after `kill -9` | 1095 |
| Judge and prove are skipped, because they were finished | 1096, 1097 |
| The cut fix runs again | 1098 |
| SonarQube passes a commit, then the merge | 1256, 1259 |
| SonarQube refuses the same item twice, then it is parked | 1228, 1234, 1235 |

The kill itself is in [supervisor.jsonl](runs/night-20261223-084731/supervisor.jsonl), written by the process that did it.

One sentence about the target app is withheld in 10 lines of the log and 1 line of the report, because a person is still looking at it. No event and no number changed. [WITHHELD.md](runs/night-20261223-084731/WITHHELD.md) names the lines and gives the hashes of the original files.

## What the night did

23 December 2026, 14:17 to 20:32 IST. Every number here comes from the run log, and `npm run recount` checks the main ones again.

| | |
|---|---|
| Length of the run | 6 hours 15 minutes |
| Emails read in the first pass | 1,520: 38 emails, 10 customers, 4 languages |
| Real defects the Judge sent to the Builder | 8 |
| Pull requests opened | 6 |
| Fixed, passed by SonarQube and merged | **4** |
| Refused by SonarQube, each on two tries | 2 |
| Refused by the crew's own check | 2 |
| Left for a person, with the reason | 23, the four refused ones included |
| Planned kill in the middle of a fix | 1, at 14:31:32 |
| Finished steps that ran twice | **0** |
| Agent cost, Tirion's estimate at API prices | $5.62 |

| Pull request | What the customer got | What they get now |
|---|---|---|
| [7](https://github.com/PDGamerSG/documenso/pull/7) merged | `Lucas Smith on behalf of "Acme Legal" has invited you to sign` | `sender@example.com on behalf of "Acme Legal" has invited you to sign` |
| [8](https://github.com/PDGamerSG/documenso/pull/8) merged | `Hi ,` | The empty greeting is gone. The email starts with its first sentence |
| [10](https://github.com/PDGamerSG/documenso/pull/10) merged | `has been removed from the document "Lease.pdf" by an administrator.` | `recipient@example.com has been removed from the document "Lease.pdf" by an administrator.` |
| [12](https://github.com/PDGamerSG/documenso/pull/12) merged | `Hi, (sender@example.com)` | `Hi, sender@example.com (sender@example.com)` |
| [9](https://github.com/PDGamerSG/documenso/pull/9), [11](https://github.com/PDGamerSG/documenso/pull/11) refused | An invitation "by" nobody, and Lucas Smith again | Not merged. New code had 66.7% coverage, and the gate asks for 80% |

Four merges is a small number. Each one needed a test that failed first, an unchanged email for the ordinary customer, and a passed gate on the exact commit. Of the parked items, 13 are one product question: the app's own input rule refuses some real names.

Hindi, Tamil, emoji and 60-letter names came through whole. The bugs are in empty values and in placeholders between quotes.

## What went wrong

- **The work ran out early.** The last fix was merged after 47 minutes. After that the crew only checked again every 15 minutes, as the plan had said it would. It adds no filler work.
- **The crew's own check was too strict.** It refused two fixes for `You have rejected the document {documentName}`, a line that everyone who rejects a document gets. The code of both fixes looks right. In one, the check compared the invisible padding behind the preview line. In the other, it blamed the fix for the same defect in a different email. Both stay open in the official result. A later run on the repaired crew fixed them, see below.
- **Pull request 7 fixes the headline only.** A sentence lower in the same email still starts with a gap when the sender has no name. The crew left that one for a person, because the cause is in the code that sends the email.
- **We did not keep our own plan fully.** `runs/PLAN.md` says that nobody touches this repository's code during the run. We had Tirion write `npm run plug-test` and parts of the project site in separate folders, on their own branches, and we also wrote documents and cut the video. That work shared the machine and the Tirion plan with the crew. No code was merged to `main` in that time, and nobody touched the crew, its folder, the tagged code it ran or the fork.
- **The Judge once left no valid verdict.** The crew tried the item again and then left it for a person.

## SonarQube said no, and our crew had no answer

Fork pull requests [9](https://github.com/PDGamerSG/documenso/pull/9) and [11](https://github.com/PDGamerSG/documenso/pull/11) were refused twice each, at 66.7% coverage on new code. The gate was right. The crew's test showed the email only for the customer with no name, so half of the new condition was never run.

The fault was in our design. The Builder was told the percentage, but the crew's own code refused any change to that test. It had no way to pass, on any number of tries. Both pull requests stay open, as the night left them.

**What we changed after the night.** Tirion repaired the crew in [pull request 22](https://github.com/PDGamerSG/customer-zero/pull/22):

- The proving test now also shows the email for an ordinary name.
- When SonarQube asks for more coverage, the Builder is told the file, the line and the branch that no test runs. It may then add test cases. Code checks that every line of the first test is still there.
- The crew's own check ignores invisible padding, and does not blame a fix for a defect that another email already had.

SonarQube found a slow regular expression in that repair, and Tirion replaced it before the merge.

**Then we let the repaired crew try again,** in two short runs from 20:52 to 21:15. They are not part of the night, and their results are not in the table above. All four refused fixes passed SonarQube on the first try and were merged as new pull requests:

| Pull request | What the customer got | What they get now |
|---|---|---|
| [13](https://github.com/PDGamerSG/documenso/pull/13) | `Zoë 🚀 O’Brien has rejected the document {documentName}` | `Zoë 🚀 O’Brien has rejected the document "Lease.pdf"` |
| [14](https://github.com/PDGamerSG/documenso/pull/14) | `You have rejected the document {documentName}` | `You have rejected the document "Lease.pdf"` |
| [15](https://github.com/PDGamerSG/documenso/pull/15) | A line that says only `by` | No empty line. The night's version of this fix was refused as pull request 9 |
| [16](https://github.com/PDGamerSG/documenso/pull/16) | `Lucas Smith has removed you from the document` | `The sender has removed you from the document`. The night's version was refused as pull request 11 |

The gate refused nothing in these runs. So they do not show a refusal repaired within one run. They show that the night's refusals pointed at a fault, the crew was repaired, and the next run passed. The logs are in [runs/followup](runs/followup).

## How it works

```mermaid
flowchart LR
  P[Postmaster, Sender, Inspector<br/>plain code] -->|finding| J[Judge<br/>Omega agent]
  J -->|real defect| B[Builder<br/>Omega agent, Tirion]
  B -->|failing test and fix| G[Gatekeeper<br/>plain code]
  G -->|pull request| S{SonarQube gate}
  S -->|refused| B
  S -->|passed| M[Merge into our fork]
  J -->|unsure| H[A person]
  G -->|still refused| H
```

| Role | Job | Done by |
|---|---|---|
| Postmaster | Lists the emails, customers and languages for the night | Plain code |
| Sender | Renders them | Plain code |
| Inspector | Checks that every value came out whole | Plain code |
| Judge | Decides if a finding is a real defect, and names the line that causes it | Omega agent, Tirion as its model |
| Builder | Writes a test that fails, then the fix | Omega agent, Tirion as its model |
| Gatekeeper | Runs the tests again, opens the pull request, waits for SonarQube, sends failures back | Plain code |
| Reporter | Sums up the morning report in three lines. Plain code writes the rest from the log | Omega agent, Tirion as its model |

A rule finds each defect, not a model. The check compares two renders of the same email, one with markers and one with the customer's values.

**Omega** runs the three agents and their handoffs. It also runs each work item as a durable task with seven saved steps: judge, prove, fix, verify, publish, gate, merge. After a kill, the next start skips the finished steps and repeats only the one that was cut.

**SonarQube** decides what may be merged, on the exact commit. A refusal goes back to the Builder, and if the repair is refused too, to a person. It failed our own code first: see [docs/sonarqube.md](docs/sonarqube.md).

## What we knew before the run

We rendered ten broken emails by hand before the crew existed, to see if the idea was worth a night, and shaped the rules on them. So three of the four merged fixes were for defects we had already seen. Pull request 10 was new to us. The crew was not given our list.

Two more fixes, pull requests [2](https://github.com/PDGamerSG/documenso/pull/2) and [6](https://github.com/PDGamerSG/documenso/pull/6), were merged in trials before the night. They are not counted above.

## Run it on your app

You need Tirion, a clone of your app, and a SonarQube project for it.

1. Describe the app in `targets/<app>.json`. Copy [targets/documenso.json](targets/documenso.json).
2. Write an adapter that lists your emails and renders one with given values, like [adapters/documenso](adapters/documenso).
3. Set `AGENT_CMD` to the full path of `scripts/run-tirion.sh` and `TARGET_NODE` to the Node program of your app. Then start the night:

```bash
npm run night -- --plug-after 10 -- --target targets/documenso.json --hours 6
```

The first part is for the supervisor, which starts the crew again if it dies. `--plug-after 10` makes it kill the crew once, on purpose. Leave it out for a normal night.

## Limits

- One app so far. If the code that sends an email changes, its adapter entry must change too.
- It checks the email that the template produces, not how a mail program shows it.
- The fixes are small. The work is in finding them and proving them.
- The crew merges into our own fork. Nothing has been sent to the documenso project.
- When a fix would change what the app accepts, or the Judge is unsure, the crew stops and asks. documenso's own input rule refuses some real names, such as Hindi names with an invisible joiner. That is a product decision, so the crew leaves it to a person.

Testing emails with missing and long values is not new: [Courier](https://www.courier.com/blog/test-courier-emails-ai-agent) describes it for its own templates. What we add is the failing test, the fix in the app's own code, and the gate.

## Who wrote what

| | |
|---|---|
| **Tirion** | The code in `src/`, `adapters/` and `test/`, and the crew's fixes. See the [session index](docs/tirion/sessions.md) |
| **People** | The idea, the decisions, the accounts and the video |

Tirion ran on `claude-sonnet-5-6`.

Other AI tools used: Claude Code, for planning, reviews, the documents, the video edit and `scripts/run-tirion.sh`.

## Licence

MIT. The adapter in `adapters/documenso` repeats the values that documenso's own code passes to its templates. documenso, and our fork of it, are under AGPL-3.0.
