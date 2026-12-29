import { z } from "zod";

export const outputId = z.uuid().toLowerCase();
const label = z.string().trim().min(1).max(100);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const reason = z.string().trim().min(3).max(300);

export const printDocumentKind = z.enum([
  "delivery",
  "invoice",
  "confirmation",
  "label",
  "pick_list",
]);
export const printFormat = z.enum(["pdf", "zpl"]);
export const printPaper = z.enum([
  "a4",
  "letter",
  "label_100x150",
  "label_102x152",
]);
export const printTemplate = z.enum(["native", "pick_compact"]);
export const printLocation = z.strictObject({
  site: label,
  workplace: label.optional(),
});
export const printRouteInput = printLocation
  .extend({
    document: printDocumentKind,
    printer: label,
    format: printFormat,
    paper: printPaper,
    copies: z.int().min(1).max(10),
    template: printTemplate,
    available: z.boolean(),
  })
  .refine(
    ({ template, document }) =>
      template === "native" || document === "pick_list",
    {
      path: ["template"],
      message: "ERP_PRINT_TEMPLATE_UNSUPPORTED",
    },
  );
export const printRouteView = z.object({
  id: outputId,
  revision: z.int().positive(),
  route: printRouteInput,
});
export const printRouteUpdate = z.strictObject({
  expectedRevision: z.int().positive(),
  route: printRouteInput,
});
export const printRequest = printLocation.extend({
  requestId: outputId,
  kind: printDocumentKind,
  sourceId: outputId,
});
export const printState = z.enum([
  "blocked",
  "queued",
  "claimed",
  "accepted",
  "printed",
  "failed",
  "unknown",
]);
export const printAttempt = z.strictObject({
  id: outputId,
  executor: z.enum(["browser", "test", "device"]),
  deviceId: outputId.optional(),
  stationId: outputId.optional(),
  requestId: outputId.optional(),
  state: printState,
  at: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  recordedAt: z.iso.datetime().optional(),
  reconciledAt: z.iso.datetime().optional(),
  reconciliationReason: reason.optional(),
  receipt: z.string().max(120).optional(),
});
export const printJobView = z.strictObject({
  id: outputId,
  kind: printDocumentKind,
  sourceId: outputId,
  reference: z.string(),
  sha256: digest,
  filename: z.string(),
  sourceVersion: z.string().optional(),
  documentLanguage: z.string().optional(),
  pickState: z.enum(["preview", "confirmed"]).optional(),
  template: printTemplate,
  workflowRunId: outputId.optional(),
  location: printLocation,
  routing: printRouteInput.nullable(),
  state: printState,
  errorCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  reprintOf: outputId.nullable(),
  reprintReason: reason.optional(),
  attempts: z.array(printAttempt),
});
export const printClaim = z.discriminatedUnion("executor", [
  z.strictObject({ executor: z.literal("browser") }),
  z.strictObject({ executor: z.literal("test"), routeId: outputId }),
]);
export const printAck = z.strictObject({
  attemptId: outputId,
  outcome: z.enum(["accepted", "printed", "failed", "unknown"]),
  receipt: z.string().trim().min(1).max(120).optional(),
});
export const printReconcile = z.strictObject({
  attemptId: outputId,
  outcome: z.enum(["accepted", "printed", "failed"]),
  reason,
});
export const printReprint = z.strictObject({ requestId: outputId, reason });

export const mailSettings = z.strictObject({
  senderId: outputId,
  recipient: z.email().max(320).optional(),
  language: z.enum(["document", "de", "en"]),
  template: z.enum(["configured", "standard"]),
  attachment: z.enum(["pdf", "pdf_and_xrechnung"]),
});
export const outputRuleInput = z
  .discriminatedUnion("action", [
    z.strictObject({
      name: label,
      action: z.literal("issue_invoice"),
      issuerReleaseId: outputId,
      shippingMethodId: outputId.optional(),
    }),
    z.strictObject({
      name: label,
      action: z.enum(["email_invoice", "email_confirmation", "email_delivery"]),
      shippingMethodId: outputId.optional(),
      mail: mailSettings,
    }),
  ])
  .refine(
    (rule) =>
      !("mail" in rule) ||
      rule.action === "email_invoice" ||
      rule.mail.attachment === "pdf",
    {
      path: ["mail", "attachment"],
      message: "ERP_OUTPUT_ATTACHMENT_UNSUPPORTED",
    },
  );
export const outputRuleView = z.strictObject({
  id: outputId,
  revision: z.int().positive(),
  active: z.boolean(),
  rule: outputRuleInput,
});
export const outputRuleState = z.strictObject({
  expectedRevision: z.int().positive(),
  active: z.boolean(),
});

export type PrintDocumentKind = z.infer<typeof printDocumentKind>;
export type PrintLocation = z.infer<typeof printLocation>;
export type PrintRouteInput = z.infer<typeof printRouteInput>;
export type PrintRouteView = z.infer<typeof printRouteView>;
export type PrintJobView = z.infer<typeof printJobView>;
export type PrintAttempt = z.infer<typeof printAttempt>;
export type PrintClaim = z.infer<typeof printClaim>;
export type PrintAck = z.infer<typeof printAck>;
export type PrintReconcile = z.infer<typeof printReconcile>;
export type OutputRuleInput = z.infer<typeof outputRuleInput>;
export type OutputRuleView = z.infer<typeof outputRuleView>;
export type MailSettings = z.infer<typeof mailSettings>;
