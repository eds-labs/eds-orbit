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

export const salesOutputSendInput = z.strictObject({
  idempotencyKey: uuid,
  recipient: z.string().trim().pipe(z.email().max(320)),
  sha256: digest,
  confirmed: z.literal(true),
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
});

export const salesOutputView = z.object({
  document: z.object({
    reference: z.string(),
    revision: z.number().int().nullable(),
    documentDate: z.iso.date().optional(),
    language: z.string(),
    recipient: z.string(),
    filename: z.string(),
    sha256: digest,
  }),
  canSend: z.boolean(),
  sends: z.array(salesOutputSendView),
});

export type SalesOutputKind = z.output<typeof salesOutputKind>;
export type SalesOutputSendInput = z.output<typeof salesOutputSendInput>;
export type SalesOutputSend = z.output<typeof salesOutputSendView>;
export type SalesOutput = z.output<typeof salesOutputView>;
