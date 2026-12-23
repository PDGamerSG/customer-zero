// The three real lines shown under "What the customer gets".
import type { CheckedFinding, RenderCheck } from "../lib/render-check.ts";
import { bodyLines, findEmail, REJECTION, VERIFICATION } from "./emails.ts";
import { isMarked } from "./marks.ts";

export type GetsRow = { caseId: string; line: string; findings: CheckedFinding[]; text: string };

const WANTED = [
  {
    caseId: REJECTION,
    holds: "{documentName}",
    text: "The code name of the value is shown instead of the value. Everyone who rejects a document gets this one. It is in the title and preview line of the email.",
  },
  {
    caseId: VERIFICATION,
    holds: "Hi ",
    text: "The signer was added without a name. The greeting has a hole in it.",
  },
  {
    caseId: "document-invite.first-send",
    holds: "Lucas Smith",
    text: "Lucas Smith is sample text left in the template. He appears only when the sender's account has no name, which is rare.",
  },
];

/** A row whose line is not in the data is left out. */
export function getsRows(data: RenderCheck): GetsRow[] {
  return WANTED.flatMap(({ caseId, holds, text }) => {
    const email = findEmail(data, caseId, "no-name");
    if (!email) return [];
    const line = [email.title, ...bodyLines(email)].find(
      (candidate) => candidate.includes(holds) && isMarked(candidate, email.findings),
    );
    return line === undefined ? [] : [{ caseId, line, findings: email.findings, text }];
  });
}
