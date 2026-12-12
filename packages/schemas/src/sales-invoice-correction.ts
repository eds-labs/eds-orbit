import { z } from "zod";
import { salesRefundProgress } from "./finance-refunds.ts";

const kind = z.enum(["quantity", "value"]);
const originalTax = z.literal("original_tax");
const unsignedDecimal = z
  .string()
  .max(32)
  .regex(/^\d+(?:\.\d{1,6})?$/u);
const micros = z.string().regex(/^\d+$/u);
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);
const correctionDraft = {
  issueDate: z.iso.date(),
  reason: z.string().trim().min(3).max(500),
  taxTreatment: originalTax,
};

const quantityDraft = z.strictObject({
  ...correctionDraft,
  kind: z.literal("quantity"),
  lines: z
    .array(
      z.strictObject({
        positionId: z.uuid(),
        quantity: unsignedDecimal,
      }),
    )
    .min(1)
    .max(100),
});

const valueDraft = z.strictObject({
  ...correctionDraft,
  kind: z.literal("value"),
  lines: z
    .array(
      z.strictObject({
        positionId: z.uuid(),
        netAmount: unsignedDecimal,
      }),
    )
    .min(1)
    .max(100),
});

export const salesInvoiceCorrectionPreviewInput = z.discriminatedUnion("kind", [
  quantityDraft,
  valueDraft,
]);

const confirmation = {
  requestId: z.uuid(),
  approvalHash,
  confirmed: z.literal(true),
};

export const salesInvoiceCorrectionInput = z.discriminatedUnion("kind", [
  quantityDraft.extend(confirmation),
  valueDraft.extend(confirmation),
]);

export const salesInvoiceCorrectionLine = z.strictObject({
  positionId: z.uuid(),
  description: z.string(),
  quantity: unsignedDecimal.optional(),
  unitCode: z.string().optional(),
  netMicros: micros,
  taxMicros: micros,
});

const amounts = {
  netMicros: micros,
  taxMicros: micros,
  totalMicros: micros,
};

const correctionDetail = {
  ...amounts,
  kind,
  issueDate: z.iso.date(),
  currency: z.string(),
  lines: z.array(salesInvoiceCorrectionLine).min(1).max(100),
};

export const salesInvoiceCorrectionPreview = z.strictObject({
  ...correctionDetail,
  approvalHash,
});

export const salesInvoiceCorrectionView = z.strictObject({
  ...correctionDetail,
  id: z.uuid(),
  originalInvoiceId: z.uuid(),
  number: z.string(),
  taxTreatment: originalTax,
  reason: z.string(),
  appliedCreditInvoiceId: z.uuid().nullable(),
  customerCreditInvoiceId: z.uuid().nullable(),
  appliedAmountMicros: micros,
  customerCreditAmountMicros: micros,
  refunds: salesRefundProgress.optional(),
  createdAt: z.iso.datetime(),
});

export const salesInvoiceCorrectionContext = z.strictObject({
  originalInvoiceId: z.uuid(),
  currency: z.string(),
  issueDate: z.iso.date(),
  canBook: z.boolean(),
  lines: z.array(
    z.strictObject({
      positionId: z.uuid(),
      description: z.string(),
      unitCode: z.string().optional(),
      availableQuantity: unsignedDecimal,
      availableNetMicros: micros,
    }),
  ),
  corrections: z.array(salesInvoiceCorrectionView),
});

export type SalesInvoiceCorrectionPreviewInput = z.output<
  typeof salesInvoiceCorrectionPreviewInput
>;
export type SalesInvoiceCorrectionInput = z.output<
  typeof salesInvoiceCorrectionInput
>;
export type SalesInvoiceCorrectionLine = z.output<
  typeof salesInvoiceCorrectionLine
>;
export type SalesInvoiceCorrectionPreview = z.output<
  typeof salesInvoiceCorrectionPreview
>;
export type SalesInvoiceCorrection = z.output<
  typeof salesInvoiceCorrectionView
>;
export type SalesInvoiceCorrectionContext = z.output<
  typeof salesInvoiceCorrectionContext
>;
