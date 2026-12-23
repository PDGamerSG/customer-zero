# Morning report

> Summary written by the agent; every number below comes from the log.
>
> Last night 40 pairs were rendered: 12 were clean, there were 30 findings, and 3 fixes were merged.
> 4 things need you: quoted placeholders printing literally in delete dialogs (two kinds), an empty recipient name, and a real customer name the app rejects.
> Failed fixes, gate rejections and restarts were all 0, and the money spent was $1.5090.

- Pairs rendered: 40, clean: 12, findings: 30.
- Fixes merged: 3, 4 things need you.
- Failed fixes: 0, gate rejections: 0, restarts: 0, spent: $1.5090 (fix results with no cost recorded: 0).

## Fixed and merged

| Template | Customer | Before | After | Pull request | Gate and commit |
| --- | --- | --- | --- | --- | --- |
| document-rejected.owner | emoji | Zoë 🚀 O’Brien has rejected the document {documentName} | Zoë 🚀 O’Brien has rejected the document "Lease.pdf" | https://github.com/PDGamerSG/documenso/pull/13 | passed d83fde71aef3e2cdfb425c033398f21d6d17bd6a |
| document-rejection-confirmed.recipient | emoji | You have rejected the document {documentName} | You have rejected the document "Lease.pdf" | https://github.com/PDGamerSG/documenso/pull/14 | passed e1791ed4e31e0083f7b707e01c0435a477a0206c |
| organisation-invite.member | missing-name | by | Accept http://localhost:3000/organisation/invite/tokenDecline http://localhost:3000/organisation/decline/token | https://github.com/PDGamerSG/documenso/pull/15 | passed 6d556cf6c5d1b111415d2c7f3a2c5d3fad18a0d0 |

## Needs you

| Count | Customer | Reason | Templates |
| --- | --- | --- | --- |
| 1 | every customer | Quotes make a placeholder print literally in "You must enter '{deleteMessage}' to proceed" (apps/remix/app/components/dialogs/admin-organisation-delete-dialog.tsx, apps/remix/app/components/dialogs/organisation-delete-dialog.tsx, apps/remix/app/components/dialogs/team-delete-dialog.tsx, apps/remix/app/components/dialogs/token-delete-dialog.tsx, apps/remix/app/components/dialogs/webhook-delete-dialog.tsx); an email render cannot prove it | catalogue |
| 1 | every customer | Quotes make a placeholder print literally in "You must type '{deleteMessage}' to confirm" (apps/remix/app/components/dialogs/folder-delete-dialog.tsx, apps/remix/app/components/dialogs/organisation-email-domain-delete-dialog.tsx); an email render cannot prove it | catalogue |
| 1 | missing-name | needs-person: A recipient can have an empty name (stored as an empty string rather than null), and then the document owner reads a preview and body that begin with a blank where the signer should be named ("has rejected the document ..."). The subject line, built in the same job, likewise ends at "Rejected by" with nothing after it. | document-rejected.owner |
| 2 | emoji-family | the app's own input rule refuses this customer's real name | organisation-invite.member, recipient-removed-from-document.recipient |

## Found nothing

Clean pairs: 12

## What went wrong tonight

None (0).

## Numbers

- Templates: 4
- Customers: 10
- Pairs rendered: 40
- Clean: 12
- Findings: 30
  - empty-slot: 4
  - raw-placeholder: 20
  - rejected-at-input: 4
  - sample-default-leak: 2
- Fixes merged: 3
- Failed fixes: 0
- Fixes rejected by the gate: 0
- Parked for a person: 5
- Restarts seen: 0
- True working time: 0h 15m 55s
- Money spent: $1.5090 (fix results with no cost recorded: 0)
- Ledger: clean 12, fixed 22, parked 6, rejected 0
- 52 hostile checks passed, 5 kinds of finding held for private review
