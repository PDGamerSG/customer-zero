# Customer Zero

**Team PDGamerSG**

- Pallab Das ([@pdgamersg](https://github.com/PDGamerSG))

Live link: [customer-zero.pallabdas.me](https://customer-zero.pallabdas.me/)

<p align="center">
  <img src="docs/images/hero.png" width="760"
       alt="The Customer Zero website. Headline: Read your app's emails before your customers do. Below it, an email that says Hi, then an empty red box, then you need to enter a verification code">
</p>

**Judges:** start with [JUDGING.md](JUDGING.md). It takes five minutes and needs no keys. You can also [see the night in your browser](https://customer-zero.pallabdas.me/night.html). If that address does not open, the same site is at [customer-zero.onrender.com](https://customer-zero.onrender.com/).

A contract lands in your inbox: "**Lucas Smith** on behalf of "Acme Legal" has invited you to sign". Nobody at Acme Legal is called Lucas Smith. He is a sample name in an email template of [documenso](https://github.com/documenso/documenso), an open-source signing app with 16,000 stars. When the sender's account has no name, the email uses his.

Customer Zero is a night crew for teams whose app sends signing, billing or invite emails. It renders every email for ten invented customers in four languages, finds the ones where a value did not come out whole, fixes the code behind them, and proves the fix. It found Lucas Smith, wrote a test that fails, fixed the template, and merged the fix into a fork after SonarQube passed it: [pull request 7](https://github.com/PDGamerSG/documenso/pull/7). It never sends an email.

This repository holds the crew, the adapter for documenso, the website, and the full log of a 6 hour 15 minute run. I built it alone for the WeMakeDevs Night Shift hackathon, on 23 December 2026.

## Features

| Feature | What it does |
| --- | --- |
| Email check | Renders 38 emails for 10 customers in 4 languages and checks with plain code that every value came out whole |
| Judge | An Omega agent decides if a finding is a real defect and names the line that causes it |
| Builder | Tirion writes a test that fails, then the fix |
| Quality gate | Nothing merges until SonarQube passes the exact commit. A refusal goes back to the Builder, then to a person |
| Crash recovery | Omega saves seven steps per item. After a kill, finished steps are skipped and only the cut step runs again |
| Morning report | One page: what needs you, what went wrong, what was refused, and what customers get now |
| Recount | `npm run recount` counts a finished night again from its log and compares the report with it |
| Night viewer | A web page that draws a run log. The file stays in your browser |

## How it works

A rule finds each defect, not a model. The check compares two renders of the same email, one with markers and one with the customer's values. Then the agents take over.

```mermaid
flowchart LR
  P["Postmaster, Sender, Inspector<br/>plain code"] -->|finding| J["Judge<br/>Omega agent"]
  J -->|real defect| B["Builder<br/>Omega agent, Tirion"]
  B -->|failing test and fix| G["Gatekeeper<br/>plain code"]
  G -->|pull request| S{"SonarQube gate"}
  S -->|refused| B
  S -->|passed| M["Merge into the fork"]
  J -->|unsure| H["A person"]
  G -->|still refused| H
```

The first three roles list and render the emails and check every value. The Judge rules on each finding. The Builder writes the test and the fix. The Gatekeeper runs the tests again, opens the pull request and waits for SonarQube. A Reporter, also an Omega agent, sums up the morning report in three lines, and plain code writes the rest from the log. Tirion is the model behind all three agents.

[The architecture notes](docs/ARCHITECTURE.md) show each role, the seven saved steps and what happens after a kill. [The SonarQube page](docs/sonarqube.md) shows what the gate caught, first in this project's own code.

## The official night

23 December 2026, 14:17 to 20:32 IST. The [plan](runs/PLAN.md) was committed before the start. The numbers come from the [run log](runs/night-20261223-084731/night.jsonl), and the crew wrote the [morning report](runs/night-20261223-084731/report.md) itself.

| | |
|---|---|
| Length of the run | 6 hours 15 minutes |
| Emails read in the first pass | 1,520: 380 pairs of email and customer in the log, each in 4 languages |
| Real defects the Judge sent to the Builder | 8 |
| Pull requests opened | 6 |
| Fixed, passed by SonarQube and merged | **4** |
| Refused by SonarQube, each on two tries | 2 |
| Refused by the crew's own check | 2 |
| Left for a person, with the reason | 23, in 10 groups, the four refused ones included |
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

How to read the log and the report: one item, `4d2a7e71d33503e0`, was judged at line 829 and again at line 1447. That is not a repeated step. A saved step belongs to one version of an email template, and pull request 7 had changed that template in between. The report's "320 clean" includes 6 pairs that were clean only after a fix, and its ledger line counts pairs, not items.

Four merges is a small number. Each one needed a test that failed first, an unchanged email for the ordinary customer, and a passed gate on the exact commit. Of the parked items, 13 are one product question: the app's own input rule refuses some real names.

Hindi, Tamil, emoji and 60-letter names came through whole. The bugs are in empty values and in placeholders between quotes.

**What I knew before the run.** I had ten broken emails rendered by hand before the crew existed, to see if the idea was worth a night, and shaped the rules on them. So three of the four merged fixes were for defects I had already seen. Pull request 10 was new to me. The crew was not given that list. Two more fixes, pull requests [2](https://github.com/PDGamerSG/documenso/pull/2) and [6](https://github.com/PDGamerSG/documenso/pull/6), were merged in trials before the night. They are not counted above.

### What went wrong

- **The work ran out early.** The last fix was merged after 47 minutes. After that the crew only checked again every 15 minutes, as the plan had said it would. It adds no filler work.
- **The crew's own check was too strict.** It refused two fixes for `You have rejected the document {documentName}`, a line that everyone who rejects a document gets. In one, it compared the invisible padding behind the preview line. In the other, it blamed the fix for the same defect in a different email. Both stay parked in the official result. A later run on the repaired crew fixed them, see below.
- **Pull request 7 fixes the headline only.** A sentence lower in the same email still starts with a gap when the sender has no name. The crew left that one for a person, because the cause is in the code that sends the email.
- **I did not keep my own plan fully.** `runs/PLAN.md` says that nobody touches this repository's code during the run. Tirion wrote `npm run plug-test` and parts of the website in that time, in separate folders and on their own branches. Documents and the video were made then too. That work shared the machine and the Tirion plan with the crew. No code was merged to `main` before the run ended, and nobody touched the crew, its folder, the tagged code it ran or the fork.
- **The Judge once left no valid verdict.** The crew tried the item again and then left it for a person.

### SonarQube said no, and the crew had no answer

Fork pull requests [9](https://github.com/PDGamerSG/documenso/pull/9) and [11](https://github.com/PDGamerSG/documenso/pull/11) were refused twice each, at 66.7% coverage on new code. The gate was right. The crew's test showed the email only for the customer with no name, so half of the new condition was never run.

The fault was in my design. The Builder was told the percentage, but the crew's own code refused any change to that test. It had no way to pass, on any number of tries. Both pull requests stay open, with the commits and gate results of the night.

**The repair.** After the night, Tirion repaired the crew in [pull request 22](https://github.com/PDGamerSG/customer-zero/pull/22):

- The proving test now also shows the email for an ordinary name.
- When SonarQube asks for more coverage, the Builder is told the file, the line and the branch that no test runs. It may then add test cases. Code checks that every line of the first test is still there.
- The crew's own check ignores invisible padding, and does not blame a fix for a defect that another email already had.

SonarQube found a slow regular expression in that repair, and Tirion replaced it before the merge.

**The second try.** The repaired crew got the four refused items again, in two short runs from 20:52 to 21:15. They are not part of the night, and their results are not in the table above. All four fixes passed SonarQube on the first try and were merged as new pull requests:

| Pull request | What the customer got | What they get now |
|---|---|---|
| [13](https://github.com/PDGamerSG/documenso/pull/13) | `Zoë 🚀 O’Brien has rejected the document {documentName}` | `Zoë 🚀 O’Brien has rejected the document "Lease.pdf"` |
| [14](https://github.com/PDGamerSG/documenso/pull/14) | `You have rejected the document {documentName}` | `You have rejected the document "Lease.pdf"` |
| [15](https://github.com/PDGamerSG/documenso/pull/15) | A line that says only `by` | No empty line. The night's version of this fix was refused as pull request 9 |
| [16](https://github.com/PDGamerSG/documenso/pull/16) | `Lucas Smith has removed you from the document` | `The sender has removed you from the document`. The night's version was refused as pull request 11 |

The gate refused nothing in these runs. So they do not show a refusal repaired within one run. They show that the night's refusals pointed at a fault, the crew was repaired, and the next run passed. The logs are in [runs/followup](runs/followup).

## Screenshots

Taken from the live site and from the crew's own report on 23 December 2026, at 1440 x 900.

<p align="center">
  <img src="docs/images/night.png" width="860"
       alt="The night viewer: 4 fixes merged, 10 left for you. A timeline with one row for each item, a line for the planned kill at 14:31, green stars for merges and red crosses for gate refusals">
  <br><em>The official night, drawn from its log. The line at 14:31 is the planned kill.</em>
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/images/wall.png"
         alt="A wall of small envelopes, one for each rendered email. The broken ones are red"></td>
    <td width="50%"><img src="docs/images/report.png"
         alt="The morning report as an email: 4 fixes merged, 10 need you, 8 things went wrong"></td>
  </tr>
  <tr>
    <td><em>An early check with 8 customers: 1,216 emails, broken ones in red.</em></td>
    <td><em>The morning report that the crew wrote.</em></td>
  </tr>
</table>

## Tech stack

| Component | Purpose | License |
| --- | --- | --- |
| [Tirion](https://github.com/tirioncode/tirion) | Coding agent. Wrote the crew, and is the model behind its three agents | See its own terms |
| [Omega core](https://github.com/future-agi/omega) 1.9.0 | Agents, handoffs, durable steps | Apache-2.0 |
| [SonarQube Cloud](https://sonarcloud.io/project/overview?id=PDGamerSG_customer-zero) | Quality gate for this repository and for the fork | Hosted service |
| Node.js 22 and TypeScript 7 | The crew. Node runs the TypeScript files directly | MIT, Apache-2.0 |
| React 19 and Vite 8 | The website | MIT |
| GSAP, Lenis, Base UI, Anek fonts | Motion, scrolling, controls and type on the website | See [notices](THIRD_PARTY_NOTICES.md) |

## Quick start

You need Node.js 22.18 or later and git. No keys, no Docker, no target app. If a step fails, see [the troubleshooting guide](docs/TROUBLESHOOTING.md).

```bash
git clone https://github.com/PDGamerSG/customer-zero.git
cd customer-zero
npm ci --ignore-scripts
npm run plug-test                                  # kills a crew in the middle of a fix and starts it again
npm run recount -- runs/night-20261223-084731      # counts the official night again from its log
```

`plug-test` uses stand-ins for Tirion, GitHub and SonarQube. The kill, the processes and the saved steps are real.

### Checks

```bash
npm run typecheck
npm test
```

[CI](.github/workflows/ci.yml) runs the type check, the tests with coverage, the website build and the SonarQube scan on every pull request and on `main`.

### Run it on your app

You need Tirion, a clone of your app, and a SonarQube project for it. [The configuration page](docs/CONFIGURATION.md) has the steps. The official night was started like this:

```bash
npm run night -- --plug-after 10 -- --target targets/documenso.json --hours 6.25
```

### Deploy

The website is a static site on Render, built from `site/` on `main` as [render.yaml](render.yaml) describes. The crew runs on your own machine.

## Repository map

| Path | What it holds |
| --- | --- |
| `src/crew` | The roles, their prompts, and the seven steps of a work item |
| `src/echo`, `src/hostile.ts` | The check that every value came out whole |
| `src/ops`, `src/supervise.ts` | The supervisor that restarts the crew and can kill it once on purpose |
| `src/tools` | Tirion, git, GitHub and SonarQube, each behind one small interface |
| `src/recount.ts`, `src/report.ts` | The recount and the morning report |
| `adapters/documenso` | Lists and renders documenso's 38 emails |
| `customers`, `targets` | The 10 invented customers, 5 more for the hostile checks, and the settings of a target app |
| `runs` | The plan, the official night and the follow-up runs |
| `site` | The website and the night viewer |
| `test` | The tests, with the kill test and its stand-ins |

## Documentation

- [Judge guide](JUDGING.md): each scoring area with a command, a file and the expected result.
- [Architecture](docs/ARCHITECTURE.md): the roles, one work item step by step, and what a restart does.
- [Configuration](docs/CONFIGURATION.md): every setting, and how to run the crew on another app.
- [Troubleshooting](docs/TROUBLESHOOTING.md): problems at setup and during a night.
- [SonarQube](docs/sonarqube.md): what the gate checks, caught and refused.
- [Tirion sessions](docs/tirion/sessions.md): which session wrote which part.

### Who wrote what

| Who | What |
| --- | --- |
| **Tirion** | The code in `src/`, `adapters/`, `test/` and `site/`, and the crew's fixes, on `claude-sonnet-5-6` |
| **Pallab Das** | The idea, the decisions, the accounts and the video |

Other AI tools used: Claude Code, for planning, reviews, the documents, the video edit and `scripts/run-tirion.sh`.

## Known limits

- One app so far. If the code that sends an email changes, its adapter entry must change too.
- It checks the email that the template produces, not how a mail program shows it.
- The fixes are small. The work is in finding them and proving them.
- The crew merges into my own fork. Nothing has been sent to the documenso project.
- When a fix would change what the app accepts, or the Judge is unsure, the crew stops and asks. documenso's own input rule refuses some real names, such as Hindi names with an invisible joiner. That is a product decision, so the crew leaves it to a person.
- One sentence about the target app is withheld in 10 lines of the night's log and 1 line of its report, because it is still under review. No event and no number changed. [WITHHELD.md](runs/night-20261223-084731/WITHHELD.md) names the lines and gives the hashes of the original files. The same sentence was replaced in the descriptions of fork pull requests 9, 11 and 12 later that evening.
- Testing emails with missing and long values is not new: [Courier](https://www.courier.com/blog/test-courier-emails-ai-agent) describes it for its own templates. What this project adds is the failing test, the fix in the app's own code, and the gate.

## License

MIT. See [LICENSE](LICENSE) and the [third-party notices](THIRD_PARTY_NOTICES.md). The adapter in `adapters/documenso` repeats the values that documenso's own code passes to its templates. documenso, and the fork of it, are under AGPL-3.0.
