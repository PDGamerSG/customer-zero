# Follow-up runs, 23 December 2026

These two runs are **not** part of the official night. The night is `runs/night-20261223-084731/`, and its log, report and numbers are unchanged.

## Why they exist
The night left four cases unfinished because of faults in the crew, not in the fixes:
- two fixes were refused by the crew's own verify step ("fix did not pass"),
- two pull requests on the fork (9 and 11) were refused by the SonarQube gate for coverage, and the crew had no allowed way to add the missing test case.

The crew was repaired in pull request 22 (commit `809c3d4`). These runs then ran the repaired crew on those four cases only, once.

## What was run
- Code: `main` at `809c3d4`, in a clean checkout.
- Target: `targets/documenso-followup.json`, the same as the night's target plus the branch prefix `customer-zero-followup/`, so the night's open pull requests 9 and 11 were left as the night left them.
- One pass, no planned kill, own state folder.

| Run | Start (UTC) | Length | Cases | Result |
|---|---|---|---|---|
| `night-20261223-152248` | 15:22:48 | 15 min 55 s | `document-rejected.owner`, `document-rejection-confirmed.recipient`, `organisation-invite.member`, `recipient-removed-from-document.recipient` | 3 pull requests opened on the fork (13, 14, 15), 3 passed the gate on the first try, 3 merged. 5 items parked for a person. Cost 1.51 USD. |
| `night-20261223-153912` | 15:39:12 | 5 min 53 s | `recipient-removed-from-document.recipient` | 1 pull request opened (16), passed the gate on the first try, merged. Cost 0.57 USD. |

The first run was started with a limit of four items. `recipient-removed-from-document.recipient` for the customer with no name was the fifth, so it was not started. The second run is that one item.

## What these runs do not show
The gate refused nothing here, so they do not show a refusal that the crew then repaired inside one run. What they show: the night's refusals pointed at the fault, the crew was repaired, and the next run passed on the first try.

`npm run recount -- runs/followup/<run>` passes 4 of 5 checks for each run. The span check fails, as it must: these runs are minutes long, not six hours.
