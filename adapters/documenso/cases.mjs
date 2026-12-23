// One case per place in the target that sends an email. `props` repeats what that caller passes,
// with its own fallbacks, so that a guarded empty value is not reported as a defect.

/** @typedef {import("./cases.d.mts").Case} Case */
/** @typedef {import("./cases.d.mts").CaseData} Data */
/** @typedef {import("./cases.d.mts").CaseContext} Context */

const JOBS = "packages/lib/jobs/definitions/emails";
const SERVER = "packages/lib/server-only";
const SIGNING = `${JOBS}/send-signing-email.handler.ts`;
const RESEND = `${SERVER}/document/resend-document.ts`;
const REJECTION = `${JOBS}/send-rejection-emails.handler.ts`;
const COMPLETED = `${JOBS}/send-document-completed-emails.handler.ts`;
const ADMIN_REMOVED = `${JOBS}/send-admin-recipient-removed-emails.handler.ts`;

/**
 * The template file is named by the part of the id before the dot.
 * @returns {Case}
 */
function emailCase(id, component, file, fields, props, occurrence = 1) {
  const [name] = id.split(".");
  const template = `packages/email/templates/${name}.tsx`;
  return { id, template, component, caller: { file, occurrence }, fields, props };
}

/** @param {Context} context */
const assets = (context) => ({ assetBaseUrl: context.webappUrl });

/** @param {Context} context */
const site = (context) => ({ ...assets(context), baseUrl: context.webappUrl });

const DOCUMENT = { documentName: "documentTitle" };
const RECIPIENT = { ...DOCUMENT, recipientName: "recipientName" };
const INVITER = { ...DOCUMENT, inviterName: "senderName" };
const ORGANISATION = { organisationName: "teamName" };
const MEMBER = { ...ORGANISATION, memberName: "senderName" };

/**
 * @param {Data} data
 * @param {Context} context
 */
function cancelProps(data, context) {
  return {
    documentName: data.documentName,
    inviterName: data.inviterName || undefined,
    inviterEmail: context.senderEmail,
    ...assets(context),
  };
}

/**
 * @param {Data} data
 * @param {Context} context
 */
function inviteProps(data, context, { customBody, organisationType, teamName }) {
  return {
    documentName: data.documentName,
    inviterName: data.inviterName || undefined,
    inviterEmail: context.senderEmail,
    ...assets(context),
    signDocumentLink: `${context.webappUrl}/sign/token`,
    customBody,
    role: "SIGNER",
    selfSigner: false,
    organisationType,
    teamName,
    includeSenderDetails: true,
    reportUrl: `${context.webappUrl}/report/token`,
  };
}

/**
 * The owner's message, or the caller's translated sentence, with the signer's variables filled in.
 * @param {Data} data
 * @param {Context} context
 */
function customBody(message, data, context) {
  return context.renderCustomEmailTemplate(message, {
    "signer.name": data.recipientName ?? "Ravi Shah",
    "signer.email": context.recipientEmail,
    "document.name": data.documentName ?? "",
  });
}

/**
 * @param {Data} data
 * @param {Context} context
 */
const personalInvite = (data, context) =>
  inviteProps(data, context, {
    customBody: customBody("", data, context),
    organisationType: "PERSONAL",
    teamName: "Personal Team",
  });

/**
 * First send and resend differ only in what stands in for a missing inviter name.
 * @param {(context: Context) => string} missingName
 */
function organisationInvite(missingName) {
  return async (/** @type {Data} */ data, /** @type {Context} */ context) => {
    const verb = await context.actionVerb("SIGNER");
    const sentence = await context.translate(
      '{inviterName} on behalf of "{0}" has invited you to {recipientActionVerb} the document "{1}".',
      {
        0: data.teamName,
        1: data.documentName,
        inviterName: data.inviterName || missingName(context),
        recipientActionVerb: verb.toLowerCase(),
      },
    );
    return inviteProps(data, context, {
      customBody: customBody(sentence, data, context),
      organisationType: "ORGANISATION",
      teamName: data.teamName,
    });
  };
}

const ORGANISATION_INVITE_FIELDS = { ...INVITER, teamName: "teamName" };

const inviteCases = [
  emailCase("document-invite.first-send", "DocumentInviteEmailTemplate", SIGNING, INVITER, personalInvite),
  emailCase(
    "document-invite.first-send-organisation",
    "DocumentInviteEmailTemplate",
    SIGNING,
    ORGANISATION_INVITE_FIELDS,
    organisationInvite(() => ""),
  ),
  emailCase(
    "document-invite.first-send-custom-message",
    "DocumentInviteEmailTemplate",
    SIGNING,
    { ...RECIPIENT, inviterName: "otherName" },
    (data, context) =>
      inviteProps(data, context, {
        customBody: customBody("Hi {signer.name}, please sign {document.name}.", data, context),
        organisationType: "PERSONAL",
        teamName: "Personal Team",
      }),
  ),
  emailCase("document-invite.resend", "DocumentInviteEmailTemplate", RESEND, INVITER, personalInvite),
  emailCase(
    "document-invite.resend-organisation",
    "DocumentInviteEmailTemplate",
    RESEND,
    ORGANISATION_INVITE_FIELDS,
    organisationInvite((context) => context.senderEmail),
  ),
];

const documentCases = [
  emailCase(
    "document-cancel.cancelled",
    "DocumentCancelTemplate",
    `${JOBS}/send-document-cancelled-emails.handler.ts`,
    { ...INVITER, cancellationReason: "customMessage" },
    (data, context) => ({
      ...cancelProps(data, context),
      cancellationReason: data.cancellationReason || "The document has been cancelled.",
    }),
  ),
  emailCase(
    "document-cancel.admin-delete",
    "DocumentCancelTemplate",
    `${SERVER}/admin/admin-super-delete-document.ts`,
    INVITER,
    cancelProps,
  ),
  emailCase(
    "document-cancel.deleted",
    "DocumentCancelTemplate",
    `${JOBS}/send-document-deleted-emails.handler.ts`,
    INVITER,
    cancelProps,
  ),
  emailCase(
    "document-super-delete.owner",
    "DocumentSuperDeleteEmailTemplate",
    `${SERVER}/document/send-delete-email.ts`,
    { ...DOCUMENT, reason: "customMessage" },
    (data, context) => ({ documentName: data.documentName, reason: data.reason, ...assets(context) }),
  ),
  emailCase(
    "document-completed.owner",
    "DocumentCompletedEmailTemplate",
    COMPLETED,
    DOCUMENT,
    (data, context) => ({
      documentName: data.documentName,
      ...assets(context),
      downloadLink: `${context.webappUrl}/documents/1`,
    }),
  ),
  emailCase(
    "document-completed.recipient",
    "DocumentCompletedEmailTemplate",
    COMPLETED,
    { ...DOCUMENT, customBody: "customMessage" },
    (data, context) => ({
      documentName: data.documentName,
      ...assets(context),
      downloadLink: `${context.webappUrl}/sign/token/complete`,
      customBody: data.customBody ? customBody(data.customBody, data, context) : undefined,
      reportUrl: undefined,
    }),
    2,
  ),
  emailCase(
    "document-pending.recipient",
    "DocumentPendingEmailTemplate",
    `${JOBS}/send-document-pending-email.handler.ts`,
    DOCUMENT,
    (data, context) => ({ documentName: data.documentName, ...assets(context) }),
  ),
  emailCase(
    "document-reminder.scheduled",
    "DocumentReminderEmailTemplate",
    "packages/lib/jobs/definitions/internal/process-signing-reminder.handler.ts",
    RECIPIENT,
    (data, context) => ({
      recipientName: data.recipientName,
      documentName: data.documentName,
      ...assets(context),
      signDocumentLink: `${context.webappUrl}/sign/token`,
      customBody: undefined,
      role: "SIGNER",
      reportUrl: `${context.webappUrl}/report/token`,
    }),
  ),
  emailCase(
    "document-recipient-signed.owner",
    "DocumentRecipientSignedEmailTemplate",
    `${JOBS}/send-recipient-signed-email.handler.ts`,
    RECIPIENT,
    (data, context) => ({
      documentName: data.documentName,
      recipientName: data.recipientName,
      recipientEmail: context.recipientEmail,
      ...assets(context),
    }),
  ),
  emailCase(
    "document-rejection-confirmed.recipient",
    "DocumentRejectionConfirmedEmail",
    REJECTION,
    { ...RECIPIENT, documentOwnerName: "otherName", reason: "rejectionReason" },
    (data, context) => ({
      recipientName: data.recipientName,
      documentName: data.documentName,
      documentOwnerName: data.documentOwnerName || context.senderEmail,
      reason: data.reason || "",
      ...assets(context),
    }),
  ),
  emailCase(
    "document-rejected.owner",
    "DocumentRejectedEmail",
    REJECTION,
    { ...RECIPIENT, rejectionReason: "rejectionReason" },
    (data, context) => ({
      recipientName: data.recipientName,
      documentName: data.documentName,
      documentUrl: `${context.webappUrl}/documents/1`,
      rejectionReason: data.rejectionReason || "",
      ...assets(context),
    }),
  ),
  emailCase(
    "document-created-from-direct-template.owner",
    "DocumentCreatedFromDirectTemplateEmailTemplate",
    `${JOBS}/send-document-created-from-direct-template-email.handler.ts`,
    DOCUMENT,
    (data, context) => ({
      recipientName: context.recipientEmail,
      recipientRole: "SIGNER",
      documentLink: `${context.webappUrl}/documents/1`,
      documentName: data.documentName,
      ...assets(context),
    }),
  ),
  emailCase(
    "access-auth-2fa.code",
    "AccessAuth2FAEmailTemplate",
    `${SERVER}/2fa/email/send-2fa-token-email.ts`,
    { documentTitle: "documentTitle", userName: "recipientName" },
    (data, context) => ({
      documentTitle: data.documentTitle,
      userName: data.userName,
      userEmail: context.recipientEmail,
      code: "123456",
      expiresInMinutes: 5,
      ...assets(context),
    }),
  ),
];

/**
 * Props for the admin-removal email, which goes to the removed recipient and to the owner.
 * @param {"recipient" | "owner"} audience
 */
const adminRemoved = (audience) => (/** @type {Data} */ data, /** @type {Context} */ context) => ({
  audience,
  documentName: data.documentName,
  recipientName: data.recipientName,
  recipientEmail: context.recipientEmail,
  ...assets(context),
});

const recipientCases = [
  emailCase(
    "recipient-removed-from-document.recipient",
    "RecipientRemovedFromDocumentTemplate",
    `${JOBS}/send-recipient-removed-email.handler.ts`,
    INVITER,
    (data, context) => ({
      documentName: data.documentName,
      inviterName: data.inviterName || undefined,
      ...assets(context),
    }),
  ),
  emailCase(
    "recipient-removed-by-admin.recipient",
    "RecipientRemovedByAdminEmailTemplate",
    ADMIN_REMOVED,
    RECIPIENT,
    adminRemoved("recipient"),
  ),
  emailCase(
    "recipient-removed-by-admin.owner",
    "RecipientRemovedByAdminEmailTemplate",
    ADMIN_REMOVED,
    RECIPIENT,
    adminRemoved("owner"),
    2,
  ),
  emailCase(
    "recipient-expired.owner",
    "RecipientExpiredTemplate",
    `${JOBS}/send-owner-recipient-expired-email.handler.ts`,
    RECIPIENT,
    (data, context) => ({
      documentName: data.documentName,
      recipientName: data.recipientName || context.recipientEmail,
      recipientEmail: context.recipientEmail,
      documentLink: `${context.webappUrl}/documents/1`,
      ...assets(context),
    }),
  ),
];

const accountCases = [
  emailCase(
    "forgot-password.request",
    "ForgotPasswordTemplate",
    `${SERVER}/auth/send-forgot-password.ts`,
    {},
    (_data, context) => ({ ...assets(context), resetPasswordLink: `${context.webappUrl}/reset-password/token` }),
  ),
  emailCase(
    "reset-password.done",
    "ResetPasswordTemplate",
    `${SERVER}/auth/send-reset-password.ts`,
    { userName: "senderName" },
    (data, context) => ({
      ...assets(context),
      userEmail: context.senderEmail,
      userName: data.userName || "",
      source: "RESET",
    }),
  ),
  emailCase(
    "confirm-email.signup",
    "ConfirmEmailTemplate",
    `${SERVER}/auth/send-confirmation-email.ts`,
    {},
    (_data, context) => ({ ...assets(context), confirmationLink: `${context.webappUrl}/verify-email/token` }),
  ),
  emailCase(
    "admin-user-created.welcome",
    "AdminUserCreatedTemplate",
    `${JOBS}/send-admin-user-created-email.handler.ts`,
    {},
    (_data, context) => ({ ...assets(context), resetPasswordLink: `${context.webappUrl}/reset-password/token` }),
  ),
  emailCase(
    "account-disabled.user",
    "AccountDisabledEmailTemplate",
    `${JOBS}/send-account-disabled-email.handler.ts`,
    {},
    (_data, context) => ({ ...assets(context), supportEmail: "support@example.com" }),
  ),
  emailCase(
    "bulk-send-complete.owner",
    "BulkSendCompleteEmail",
    "packages/lib/jobs/definitions/internal/bulk-send-template.handler.ts",
    { userName: "senderName", templateName: "documentTitle" },
    (data, context) => ({
      userName: data.userName || context.senderEmail,
      templateName: data.templateName,
      totalProcessed: 2,
      successCount: 2,
      failedCount: 0,
      errors: [],
      ...assets(context),
    }),
  ),
];

/** @param {Data} data */
const memberProps = (data, /** @type {Context} */ context) => ({
  ...site(context),
  memberName: data.memberName || "",
  memberEmail: context.recipientEmail,
  organisationName: data.organisationName,
  organisationUrl: "acme",
});

const organisationCases = [
  emailCase(
    "organisation-invite.member",
    "OrganisationInviteEmailTemplate",
    `${SERVER}/organisation/create-organisation-member-invites.ts`,
    { ...ORGANISATION, senderName: "senderName" },
    (data, context) => ({
      ...site(context),
      // The router passes `ctx.user.name || ''`.
      senderName: data.senderName || "",
      token: "token",
      organisationName: data.organisationName,
    }),
  ),
  emailCase(
    "organisation-join.member-joined",
    "OrganisationJoinEmailTemplate",
    `${JOBS}/send-organisation-member-joined-email.handler.ts`,
    MEMBER,
    memberProps,
  ),
  emailCase(
    "organisation-leave.member-left",
    "OrganisationLeaveEmailTemplate",
    `${JOBS}/send-organisation-member-left-email.handler.ts`,
    MEMBER,
    memberProps,
  ),
  emailCase(
    "organisation-delete.deleted",
    "OrganisationDeleteEmailTemplate",
    `${SERVER}/organisation/delete-organisation-email.ts`,
    ORGANISATION,
    (data, context) => ({
      ...assets(context),
      organisationName: data.organisationName,
      deletedByAdmin: false,
    }),
  ),
  emailCase(
    "organisation-limits-updated.owner",
    "OrganisationLimitsUpdatedEmailTemplate",
    `${JOBS}/send-organisation-limits-updated-email.handler.ts`,
    ORGANISATION,
    (data, context) => ({ ...assets(context), organisationName: data.organisationName }),
  ),
  emailCase(
    "organisation-limit-alert.member",
    "OrganisationLimitAlertEmailTemplate",
    `${JOBS}/send-organisation-limit-alert-email.handler.ts`,
    ORGANISATION,
    (data, context) => ({
      ...assets(context),
      organisationName: data.organisationName,
      counter: "email",
      kind: "quota",
      period: "2026-05",
    }),
  ),
  emailCase(
    "organisation-account-link-confirmation.link",
    "OrganisationAccountLinkConfirmationTemplate",
    "packages/ee/server-only/lib/send-organisation-account-link-confirmation-email.ts",
    ORGANISATION,
    (data, context) => ({
      type: "link",
      ...assets(context),
      confirmationLink: `${context.webappUrl}/confirm/token`,
      organisationName: data.organisationName,
    }),
  ),
  emailCase(
    "confirm-team-email.request",
    "ConfirmTeamEmailTemplate",
    `${SERVER}/team/create-team-email-verification.ts`,
    { teamName: "teamName" },
    (data, context) => ({ ...site(context), teamName: data.teamName, teamUrl: "acme", token: "token" }),
  ),
  emailCase(
    "team-delete.member",
    "TeamDeleteEmailTemplate",
    `${SERVER}/team/delete-team.ts`,
    {},
    (_data, context) => ({ ...site(context), teamUrl: "acme" }),
  ),
  emailCase(
    "team-email-removed.owner",
    "TeamEmailRemovedTemplate",
    `${SERVER}/team/delete-team-email.ts`,
    { teamName: "teamName" },
    (data, context) => ({
      ...site(context),
      teamEmail: context.recipientEmail,
      teamName: data.teamName,
      teamUrl: "acme",
    }),
  ),
];

/** @type {Case[]} */
export const cases = [
  ...inviteCases,
  ...documentCases,
  ...recipientCases,
  ...accountCases,
  ...organisationCases,
];
