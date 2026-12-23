# Tirion sessions

Tirion wrote the code in `src/`, `adapters/` and `test/`. Each session below is one conversation, continued with `--resume` when a review found something to change. Pull requests name their session.

| Session | What it wrote | Landed in | Runs | How the runs ended | Cost estimate |
|---|---|---|---:|---|---:|
| `sess_0bbb93b9b8583adb` | Scaffold, customer list, echo check | #1 | 2 | 2 success | $0.77 |
| `sess_64a02885a6717bf4` | Email tests and the gate on the documenso fork | [fork #1](https://github.com/PDGamerSG/documenso/pull/1) | 2 | 1 success, 1 permission_fail | $0.49 |
| `sess_907eb1d43cfa26a3` | Ledger, run log, morning report | #2 | 2 | 2 success | $0.66 |
| `sess_420e414d5336bcc0` | documenso adapter, rendering, work items | #3 | 3 | 2 success, 1 permission_fail | $2.28 |
| `sess_69a2d200a7140936` | Agent runner, driver lock, step events | #6 | 2 | 1 permission_fail, 1 success | $0.62 |
| `sess_8a307ecdbc40f0e3` | Git, GitHub and SonarQube tools | #6 | 1 | 1 success | $0.65 |
| `sess_b9b0e983977fdf3d` | Checks for typed text that could abuse an email | #4 | 3 | 1 permission_fail, 2 success | $1.55 |
| `sess_40b6a860b7fee4dc` | Judge, Builder, Gatekeeper, proof card | #6 | 1 | 1 permission_fail | $1.28 |
| `sess_78cdaf921db3a0a0` | Findings of the project's own SonarQube scans | #5 | 6 | 5 success, 1 permission_fail | $2.17 |
| `sess_78be914193ac7f22` | Durable task on Omega, kill test | #6 | 1 | 1 permission_fail | $1.33 |
| `sess_84caee3d070352b5` | Recount: checks a night from its log | #11 | 3 | 1 incomplete, 1 cancelled, 1 success | $1.60 |
| `sess_05851ca13f9935aa` | Supervisor: restarts the night, planned kill | #9 | 2 | 2 success | $1.38 |
| `sess_c40d3eaa3f793997` | Morning report as an email with a self-check | #15, #18 | 3 | 1 incomplete, 2 success | $2.57 |
| `sess_6fbcffad4a2c7394` | Night driver, passes, queue, report | #10 | 4 | 4 success | $5.63 |
| `sess_dcd7a69b07b9bc3c` | Judge, Builder and Reporter as Omega agents | #13 | 3 | 1 permission_fail, 2 success | $2.75 |
| `sess_d9611d0e8e371b57` | Grouped rows and counts in the report | #16 | 1 | 1 permission_fail | $0.39 |
| `sess_7dc23ed0730c64c1` | `npm run plug-test` | #19 | 1 | 1 success | $0.67 |
| `sess_f69f9d99f1267f48` | Answer to a coverage refusal, branch prefix | #22 | 1 | 1 permission_fail | $0.75 |
| `sess_713bacda92aac8cb` | Verify: padding, and findings on other emails | #22 | 1 | 1 permission_fail | $0.41 |
| `sess_91966b9437857c4c` | Report count, filter for the Judge's reason | #22 | 1 | 1 permission_fail | $0.29 |
| `sess_71f8fa5c0374e533` | SonarQube finding S8786 on #22 | #22 | 1 | 1 permission_fail | $0.09 |
| `sess_9910116025802857` | Recount of the committed runs, as a test | #24 | 1 | 1 permission_fail | $0.21 |
| `sess_537b96074f0ca68f` | One pass with `--once`, two missing verify tests | #28 | 1 | 1 permission_fail | $0.44 |
| `sess_9ca63e709b09754e` | Findings of the last code review | #29 | 1 | 1 permission_fail | $0.32 |
| `sess_7245e46239225eef` | Findings of the last code review | #29 | 1 | 1 permission_fail | $0.07 |

The website (#21) was written in five more sessions: `sess_33e4da02b5e123f3`, `sess_ba5263cc108ab2d0`, `sess_c44ac0bbf3cdace1`, `sess_8c4c1663508aed47` and `sess_599c002c7c005b2a`.

- Model: `claude-sonnet-5-6`. The cost is Tirion's own estimate at API prices. The runs were covered by a flat plan, so nobody was billed that amount.
- `incomplete` means that Tirion could not finish its own last check, most often because the sandbox blocks a system command.
- `permission_fail` means that Tirion asked for one command that the sandbox refuses, and the run ended there. The files were usually complete by then. A review and the tests decided what was kept.
- Short sessions that stopped before any edit are left out.
- Every run except one was started by [scripts/run-tirion.sh](../../scripts/run-tirion.sh): no network, a required sandbox, no approval bypass. `sess_7dc23ed0730c64c1` ran in Tirion's own terminal screen, so that the video could show it, also with the sandbox required.
- Each change was reviewed, and its tests were run again outside the sandbox, before it was merged.
