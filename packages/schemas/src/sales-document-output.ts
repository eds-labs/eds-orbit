import { z } from "zod";

export const salesOutputKind = z.enum([
  "offer",
  "confirmation",
  "delivery",
  "invoice",
]);

const uuid = z.uuid().toLowerCase();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);

export const salesOutputParams = z.object({
  kind: salesOutputKind,
  id: uuid,
});

export const salesOutputPdfQuery = z.object({
  sha256: digest.optional(),
  disposition: z.enum(["inline", "attachment"]).optional(),
});

export const salesOutputReconcileParams = salesOutputParams.extend({
  sendId: uuid,
});

const recipient = z.string().trim().pipe(z.email().max(320));
const plainText = (value: string) =>
  !/<\/?[a-z][^>]*>|<!--|\{\{|\$\{/iu.test(value);
const subject = z.string().max(200)
  .refine((value) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) && plainText(value), "One plain-text line")
  .trim().min(1);
const text = z.string().max(100_000)
  .refine((value) => value.trim().length > 0 &&
    !/\p{Cc}/u.test(value.replace(/[\t\r\n]/gu, "")) && plainText(value), "Plain text without template expressions");

const verifiedMailFields = {
  senderId: uuid,
  subject,
  text,
  sendAgain: z.boolean().optional(),
};
const legacySend = z.strictObject({
  idempotencyKey: uuid,
  recipient,
  sha256: digest,
  confirmed: z.literal(true),
});
export const salesOutputSendInput = z.union([
  legacySend.extend({ ...verifiedMailFields, approvalHash: digest }),
  legacySend,
]);
export const salesOutputSendPreviewInput = z.strictObject({
  ...verifiedMailFields,
  recipient,
  sha256: digest,
});

const sender = z.object({
  id: uuid,
  address: z.email().max(320),
  label: z.string().max(100).optional(),
});

const document = z.object({
  reference: z.string(),
  revision: z.number().int().nullable(),
  documentDate: z.iso.date().optional(),
  language: z.string(),
  recipient: z.string(),
  filename: z.string(),
  sha256: digest,
});

export const salesOutputSendPreviewView = salesOutputSendPreviewInput.extend({
  document,
  sender,
  templateVersion: z.string(),
  approvalHash: digest,
});

export const salesOutputSendView = z.object({
  id: uuid,
  recipient: z.email(),
  status: z.enum(["planned", "sent", "failed", "unknown", "test"]),
  createdAt: z.iso.datetime(),
  resultRef: uuid,
  messageId: z.string().optional(),
  code: z.string().optional(),
  reconciledAt: z.iso.datetime().optional(),
  senderId: uuid.optional(),
  senderAddress: z.email().max(320).optional(),
  subject: z.string().optional(),
  documentSha256: digest.optional(),
  actorId: z.string().optional(),
  templateVersion: z.string().optional(),
  filename: z.string().optional(),
  revision: z.number().int().nullable().optional(),
});

export const salesOutputView = z.object({
  document,
  composer: z.object({
    senders: z.array(sender),
    recipient: z.email().max(320).optional(),
    subject: z.string(),
    text: z.string(),
    templateVersion: z.string().optional(),
    unavailableReason: z.string().optional(),
  }).optional(),
  canSend: z.boolean(),
  sends: z.array(salesOutputSendView),
});

export type SalesOutputKind = z.output<typeof salesOutputKind>;
export type SalesOutputSendInput = z.output<typeof salesOutputSendInput>;
export type SalesOutputSend = z.output<typeof salesOutputSendView>;
export type SalesOutput = z.output<typeof salesOutputView>;
export type SalesOutputSendPreview = z.output<typeof salesOutputSendPreviewView>;
export type SalesOutputSendPreviewInput = z.output<typeof salesOutputSendPreviewInput>;
