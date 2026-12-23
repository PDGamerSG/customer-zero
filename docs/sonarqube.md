# SonarQube on this project

## What is checked
- **This repository:** `src/` and `adapters/`, on every pull request and on `main`. The gate is the default "Sonar way": 80% coverage on new code and no new bugs, vulnerabilities or unreviewed hotspots. I did not change it.
- **Coverage leaves out `adapters/`.** Adapters only run beside a separate clone of the target app, so the tests here cannot reach them. They are still analysed for bugs and vulnerabilities.
- **The documenso fork:** `packages/email` and `packages/lib`, on every pull request. The crew merges only after this gate has passed on the exact commit.

## What it caught in this project's own code
Pull requests 1 to 3 were merged before SonarQube was connected. Its first gate on `main`, at 13:07 IST on 23 December, was **red**.

| Rule | What it said | Where | Fixed in |
|---|---|---|---|
| S7727, bug | A function is passed straight to `.map(...)` | `src/customers.ts`, `adapters/documenso/render-cli.mjs` | #4, #5 |
| S2871, critical bug | A list is sorted with no compare function | `adapters/documenso/render-cli.mjs` | #4 |
| S6505, vulnerability | `npm ci` runs install scripts in CI | `.github/workflows/ci.yml` | #5 |
| S7637, vulnerability | A CI action is not pinned to a commit | `.github/workflows/ci.yml` | #5 |
| S8707, vulnerability | A path from the command line can leave the project folder | `src/customers.ts`, `adapters/documenso/boot.mjs`, `adapters/documenso/render-cli.mjs` | #5 |

The workflow file is outside the scanned folders since pull request 3. The two findings there are fixed in the code, but SonarQube would not notice if they came back.

**The lesson:** pull request 4 passed its own gate, and `main` was still red after the merge. A pull request is judged on its own new lines only. So a green pull request is not enough, and I read the gate of `main` after each merge as well.

## What it refused from the crew
In a trial on 23 December, the gate refused [the crew's second fix](https://github.com/PDGamerSG/documenso/pull/3): 0% coverage on new code, where 80% is needed. The Gatekeeper sent it back to the Builder twice. No new commit came of it, the gate refused the same commit each time, and the crew left it for a person.

The fault was in my setup, not in the fix. The fork's workflow ran the tests but did not send their coverage to SonarQube, so any fix with 20 or more new lines had to fail. I changed the workflow in [fork pull request 4](https://github.com/PDGamerSG/documenso/pull/4), before the night. I did not change the gate.

In the official night the gate checked eight commits. It passed four, which were merged, and refused four: two tries each on pull requests [9](https://github.com/PDGamerSG/documenso/pull/9) and [11](https://github.com/PDGamerSG/documenso/pull/11). Both had 66.7% coverage on new code. The Builder had one more try on each and did not raise the number, so the crew left both open for a person.

This was a fault in the crew. No line was uncovered, only one side of a condition: the test rendered the email for the customer with no name and never for an ordinary one. On pull request 9, for example, SonarQube counts 1 new line, all of it covered, and 2 new conditions, 1 of them not covered. The Builder was given the percentage, and the crew's own code refused any change to the proving test, so it had no way to pass. Tirion repaired this after the night, in [pull request 22](https://github.com/PDGamerSG/customer-zero/pull/22). SonarQube also found a slow regular expression (S8786) in that repair. The gate passed all the same, and Tirion replaced the expression before the merge.

In two short follow-up runs the repaired crew passed the gate on the first try with fork pull requests [13](https://github.com/PDGamerSG/documenso/pull/13), [14](https://github.com/PDGamerSG/documenso/pull/14), [15](https://github.com/PDGamerSG/documenso/pull/15) and [16](https://github.com/PDGamerSG/documenso/pull/16). Pull requests 15 and 16 fix the same defects as the refused pull requests 9 and 11.

## What the agents may not do
- The crew reads SonarQube's public results. It holds no SonarQube token, so it cannot change the status of an issue or the gate.
- Tirion never sees a GitHub or SonarQube token. It starts with an emptied environment.
