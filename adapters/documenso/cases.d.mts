export type FieldKind =
  | "recipientName"
  | "senderName"
  | "otherName"
  | "documentTitle"
  | "teamName"
  | "customMessage"
  | "rejectionReason";

export type CaseData = Record<string, string | null>;

export type CaseContext = {
  lang: string;
  translate(message: string, values: Record<string, string | null | undefined>): Promise<string>;
  renderCustomEmailTemplate(template: string, variables: Record<string, string>): string;
  actionVerb(role: string): Promise<string>;
  webappUrl: string;
  senderEmail: string;
  recipientEmail: string;
};

export type Case = {
  id: string;
  template: string;
  component: string;
  caller: { file: string; occurrence: number };
  fields: Record<string, FieldKind>;
  props(data: CaseData, context: CaseContext): object | Promise<object>;
};

export const cases: Case[];
