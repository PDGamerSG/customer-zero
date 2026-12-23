# Customer Zero

**A night crew that reads your app's emails before your customers do, and fixes the code behind the broken ones.**

Reject a contract in [documenso](https://github.com/documenso/documenso), an open-source signing app with 16,000 stars, and its email template gives you this title and preview line:

> You have rejected the document {documentName}

Add a signer without typing a name, and the code they need arrives like this:

> Hi , you need to enter a verification code to complete the document "Lease.pdf".

Customer Zero is for teams whose app sends signing, billing or invite emails. It renders the app's emails for a set of invented customers, finds the ones where a value did not come out whole, fixes the code, and proves the fix. It renders emails. It never sends one.

> **Status, 23 December 2026:** the crew is being built today for the WeMakeDevs Night Shift hackathon. In a short trial it merged [its first fix](https://github.com/PDGamerSG/documenso/pull/2) into our fork without help. The six-hour run has not happened yet. Results will be added here from its log.

## What it finds

| What the customer gets | Who gets it |
|---|---|
| `You have rejected the document {documentName}` | Everyone who rejects a document |
| `Hi , you need to enter a verification code` | Any signer who was added without a name |
| `Lucas Smith has invited you to sign`, a sample name left in the template | Rare: only when the sender's account has no name |

Our first pass rendered 38 emails for 8 customers in 4 languages, 1,216 in all, in under 35 seconds. It gave 296 findings, which are 18 work items. Hindi, Tamil, emoji and 60-letter names all came through whole. The bugs are in empty values and quoted placeholders.

Two customers were added later: a Hindi name spelled with an invisible joiner, and a name with a family emoji. The app's own input rule refuses both. That is a product decision, so the crew leaves it to a person.

## How it works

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

**Omega** runs the three agents, and the Judge hands its work on as an Omega handoff. The night's log has a line for every handoff between roles, also when the Gatekeeper sends work back to the Builder because SonarQube said no. Omega also runs each work item as a durable task with seven saved steps: judge, prove, fix, verify, publish, gate, merge. If the crew is killed, the next start skips the finished steps and repeats only the one that was cut. `test/kill.test.ts` kills a real process in the middle of a fix and checks this.

**SonarQube** decides what may be merged. It failed our own code first: see [docs/sonarqube.md](docs/sonarqube.md).

## Try it

Node 22.18 or later. No keys, no Docker, no target app.

```bash
npm ci --ignore-scripts
npm test
```

To run the crew you need Tirion, a clone of the target app and its SonarQube project. Set `AGENT_CMD` to the full path of `scripts/run-tirion.sh` and `TARGET_NODE` to the Node program of the target app. Then:

```bash
npm run night -- --plug-after 10 -- --target targets/documenso.json --hours 6
```

The first part is for the supervisor. It starts the crew again if it dies. `--plug-after 10` makes it kill the crew once, on purpose, from minute 10 on, in the middle of a fix. If no fix comes up for 40 minutes, it kills during another step and says so. The plan is written down before the kill. Leave the option out for a night without a planned kill.

`npm run recount -- runs/<id>` counts a finished night again from its log alone: the hours, the restarts, steps that ran twice, pull requests per item, and whether each merge had a passed gate.

## What we knew before the run

We read the templates and rendered ten defects by hand before the crew existed, to see if the idea was worth a night. The report will count those apart from anything new.

## Limits

- One app so far. Each email needs a short adapter entry with the values that its caller passes. If the caller changes, the entry must change too.
- It checks the email that the template produces. It does not check how a mail program shows it.
- The fixes are small. The work is in finding them and proving them.
- The crew merges into our own fork. Nothing has been sent to the documenso project.
- When a fix would change what the app accepts, or the Judge is unsure, the crew stops and asks.

Testing emails with missing and long values is not new: [Courier](https://www.courier.com/blog/test-courier-emails-ai-agent) describes it for its own templates. What we add is the failing test, the fix in the app's own code, and the gate.

## Who wrote what

| | |
|---|---|
| **Tirion** | The code in `src/`, `adapters/` and `test/`, and the crew's fixes. See the [session index](docs/tirion/sessions.md) |
| **People** | The idea, the decisions, the accounts and the video |

Tirion ran on `claude-sonnet-5-6`.

Other AI tools used: Claude Code, for planning, reviews, the documents and `scripts/run-tirion.sh`.

## Licence

MIT. The adapter in `adapters/documenso` repeats the values that documenso's own code passes to its templates. documenso, and our fork of it, are under AGPL-3.0.
