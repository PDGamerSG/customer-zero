# Morning report

> Summary written by the agent; every number below comes from the log.
>
> Last night rendered 380 pairs: 320 were clean, 72 findings came up, and 4 fixes were merged.
> 10 things need you; 2 fixes failed and the gate rejected 4, with new code coverage at 66.7 against a limit of 80.
> The run restarted 1 time and spent $5.6195.

- Pairs rendered: 380, clean: 320, findings: 72.
- Fixes merged: 4, 10 things need you.
- Failed fixes: 2, gate rejections: 4, restarts: 1, spent: $5.6195 (fix results with no cost recorded: 0).

## Fixed and merged

| Template | Customer | Before | After | Pull request | Gate and commit |
| --- | --- | --- | --- | --- | --- |
| document-invite.first-send-organisation | missing-name | Lucas Smith on behalf of "Acme Legal" has invited you to sign | sender@example.com on behalf of "Acme Legal" has invited you to sign | https://github.com/PDGamerSG/documenso/pull/7 | passed 2f966f37e53371b43c7144060e9e99302e93ca55 |
| document-reminder.scheduled | missing-name | Hi , | Continue by signing the document. | https://github.com/PDGamerSG/documenso/pull/8 | passed 2b122841b7d4918264b8da735a997d12136bf0f8 |
| recipient-removed-by-admin.owner | missing-name | has been removed from the document "Lease.pdf" by an administrator. | recipient@example.com has been removed from the document "Lease.pdf" by an administrator. | https://github.com/PDGamerSG/documenso/pull/10 | passed da3dab8a26ab2e3d2d6bf72f7be58c5f78ac6d65 |
| reset-password.done | missing-name | Hi, (sender@example.com) sender@example.com | Hi, sender@example.com (sender@example.com) sender@example.com | https://github.com/PDGamerSG/documenso/pull/12 | passed 108576349536381c7e28bfe6b37381e081713e00 |

## Needs you

| Count | Customer | Reason | Templates |
| --- | --- | --- | --- |
| 1 | every customer | Quotes make a placeholder print literally in "You must enter '{deleteMessage}' to proceed" (apps/remix/app/components/dialogs/admin-organisation-delete-dialog.tsx, apps/remix/app/components/dialogs/organisation-delete-dialog.tsx, apps/remix/app/components/dialogs/team-delete-dialog.tsx, apps/remix/app/components/dialogs/token-delete-dialog.tsx, apps/remix/app/components/dialogs/webhook-delete-dialog.tsx); an email render cannot prove it | catalogue |
| 1 | every customer | Quotes make a placeholder print literally in "You must type '{deleteMessage}' to confirm" (apps/remix/app/components/dialogs/folder-delete-dialog.tsx, apps/remix/app/components/dialogs/organisation-email-domain-delete-dialog.tsx); an email render cannot prove it | catalogue |
| 13 | emoji-family | the app's own input rule refuses this customer's real name | bulk-send-complete.owner, document-cancel.admin-delete, document-cancel.cancelled, document-cancel.deleted, document-invite.first-send, document-invite.first-send-organisation, document-invite.resend, document-invite.resend-organisation, organisation-invite.member, organisation-join.member-joined, organisation-leave.member-left, recipient-removed-from-document.recipient, reset-password.done |
| 1 | missing-name | needs-person: needs a private look by a person | document-invite.first-send |
| 1 | missing-name | needs-person: The broken output can reach a recipient: when a sender's custom message contains a greeting such as "Hi {signer.name}, please sign" and the recipient has no name, the email reads "Hi , please sign". An empty name is a normal value: the Recipient.name column defaults to an empty string and the recipient input schemas accept it (for example `name: z.string().max(255)`), while the column is not nullable, so the null in this case stands in for that empty string. The value is lost in send-signing-email.handler.ts, which passes the empty name as `signer.name` to renderCustomEmailTemplate before the text reaches the document-invite template as `customBody`; the template receives only the finished string and cannot repair it. The fix therefore belongs in the caller, and it needs a product decision about what an unnamed recipient should be called (their email address, a generic word, or removing the space before the punctuation). The same substitution is also used for the subject line, and by the reminder, resend and completed-document emails, so the choice should be applied consistently across them. | document-invite.first-send-custom-message |
| 1 | missing-name | needs-person: The broken output can happen, but the fix belongs in the caller. A null name cannot occur because Recipient.name is a non-null column, but it defaults to an empty string, recipient input accepts an empty name (z.string().max(255) with no minimum), and neither token rejection nor rejection on behalf of a recipient requires one. The job passes recipient.name straight to DocumentRejectedEmail, so the document owner gets a body reading ' has rejected the document "&lt;title>".', a preview line with the same missing subject, and a subject built in the same job that ends 'Rejected by ' with nothing after it. The template receives no email address to fall back to, and a template-only change would leave the subject broken. A likely fix is to pass recipient.name \|\| recipient.email to the owner template and the subject, as send-owner-recipient-expired-email.handler.ts already does. | document-rejected.owner |
| 1 | emoji | fix did not pass: raw-placeholder is still there in document-rejection-confirmed.recipient for ordinary in en | document-rejected.owner |
| 1 | missing-name | needs-person: When an organisation sends a first signing invitation with sender details included and no custom message, and the sender has no name, the message body starts with a blank where the sender belongs: ` on behalf of "&lt;team>" has invited you to sign the document "&lt;title>".`. The caller builds this sentence with `const inviterName = user.name \|\| ''` and passes the finished text to the template as `customBody`, so the template's fallback from `inviterName` to the sender's email cannot reach it. [One sentence is withheld here. It is under private review.] The fix belongs in the caller, not in the template or a component it renders. The resend path in packages/lib/server-only/document/resend-document.ts already uses `user.name \|\| user.email` for the same sentence, which a person could apply here. | document-invite.first-send-organisation |
| 1 | emoji | fix did not pass: the output for document-rejection-confirmed.recipient for ordinary in en changed.<br>before: ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍<br>after: ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ | document-rejection-confirmed.recipient |
| 2 | missing-name | gate rejected: new_coverage is 66.7 (limit 80) | organisation-invite.member, recipient-removed-from-document.recipient |

## Found nothing

Clean pairs: 320

## What went wrong tonight

| Log line | What | Detail |
| --- | --- | --- |
| 838 | Crew error | item 634fbf2a4eb19c1e: The Judge left no valid customer-zero-verdict.json for item 634fbf2a4eb19c1e |
| 897 | Failed fix | document-rejected.owner / emoji: raw-placeholder is still there in document-rejection-confirmed.recipient for ordinary in en |
| 1095 | Restart | The run was resumed |
| 1107 | Failed fix | document-rejection-confirmed.recipient / emoji: the output for document-rejection-confirmed.recipient for ordinary in en changed.<br>before: ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍<br>after: ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ ‌​‍ |
| 1228 | Gate rejection | organisation-invite.member / missing-name at c45405fbca839d60698d1befe7ce065fe40d0fde: new_coverage is 66.7 (limit 80) |
| 1234 | Gate rejection | organisation-invite.member / missing-name at 4a8903de0971dfeac2e15f6a5dc06ee3dc45e1d7: new_coverage is 66.7 (limit 80) |
| 1280 | Gate rejection | recipient-removed-from-document.recipient / missing-name at 1695213d3d6a3e53c2194011b488080777081f48: new_coverage is 66.7 (limit 80) |
| 1286 | Gate rejection | recipient-removed-from-document.recipient / missing-name at 1107a1178325999ad6cb2400e4e99a65a6408e1c: new_coverage is 66.7 (limit 80) |

## Numbers

- Templates: 38
- Customers: 10
- Pairs rendered: 380
- Clean: 320
- Findings: 72
  - empty-slot: 16
  - raw-placeholder: 20
  - rejected-at-input: 26
  - sample-default-leak: 10
- Fixes merged: 4
- Failed fixes: 2
- Fixes rejected by the gate: 4
- Parked for a person: 23
- Restarts seen: 1
- True working time: 0h 48m 50s
- Money spent: $5.6195 (fix results with no cost recorded: 0)
- Ledger: clean 386, fixed 12, parked 66, rejected 0
- 248 hostile checks passed, 9 kinds of finding held for private review
