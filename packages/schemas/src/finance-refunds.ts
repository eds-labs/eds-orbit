import { z } from "zod";

const uuid = z.uuid().toLowerCase();
const amount = z.string().regex(/^[1-9][0-9]{0,18}$/u);
const balance = z.string().regex(/^[0-9]{1,19}$/u);
const evidence = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[ -~]+$/u);
const reason = z.string().trim().min(1).max(500);
const currency = z.string();
const occurredAt = z.iso.datetime();

export const financeRefundStatus = z.enum([
  "prepared",
  "approved",
  "unknown",
  "failed",
  "executed",
]);

export const financeRefundPrepareInput = z.strictObject({
  requestId: uuid,
  amountMicros: amount,
  reason,
});

export const financeRefundApproveInput = z.strictObject({
  requestId: uuid,
  confirmed: z.literal(true),
});

export const financeRefundOutcomeInput = z.discriminatedUnion("outcome", [
  financeRefundApproveInput.extend({
    outcome: z.literal("executed"),
    externalReference: evidence,
    accountId: uuid,
    paidOn: z.iso.date(),
    rateOverride: z.string().optional(),
  }),
  financeRefundApproveInput.extend({
    outcome: z.literal("unknown"),
    evidenceReference: evidence,
    reason,
  }),
  financeRefundApproveInput.extend({
    outcome: z.literal("failed"),
    evidenceReference: evidence,
    reason,
  }),
]);

export const financeRefundEvent = z.strictObject({
  id: uuid,
  status: financeRefundStatus,
  occurredAt,
  evidenceReference: evidence.optional(),
  reason: reason.optional(),
  paymentId: uuid.optional(),
  externalReference: evidence.optional(),
});

export const financeRefundIntent = z.strictObject({
  id: uuid,
  creditInvoiceId: uuid,
  currency,
  amountMicros: amount,
  status: financeRefundStatus,
  reason,
  paymentId: uuid.nullable(),
  externalReference: evidence.nullable(),
  createdAt: occurredAt,
  updatedAt: occurredAt,
  events: z.array(financeRefundEvent),
});

export const financeRefundContext = z.strictObject({
  creditInvoiceId: uuid,
  currency,
  openMicros: balance,
  reservedMicros: balance,
  availableMicros: balance,
  canManage: z.boolean(),
  intents: z.array(financeRefundIntent),
});

export const financeRefundActionReceipt = z.strictObject({
  refundIntentId: uuid,
  creditInvoiceId: uuid,
  status: financeRefundStatus,
  paymentId: uuid.nullable(),
  occurredAt,
});

export const salesRefundProgress = z.strictObject({
  refundableAmountMicros: balance,
  intents: z.array(
    z.strictObject({
      id: uuid,
      status: financeRefundStatus,
      currency,
      amountMicros: amount,
      createdAt: occurredAt,
      settledAt: occurredAt.optional(),
    }),
  ),
});

export type FinanceRefundStatus = z.output<typeof financeRefundStatus>;
export type FinanceRefundPrepareInput = z.output<
  typeof financeRefundPrepareInput
>;
export type FinanceRefundApproveInput = z.output<
  typeof financeRefundApproveInput
>;
export type FinanceRefundOutcomeInput = z.output<
  typeof financeRefundOutcomeInput
>;
export type FinanceRefundIntent = z.output<typeof financeRefundIntent>;
export type FinanceRefundContext = z.output<typeof financeRefundContext>;
export type FinanceRefundActionReceipt = z.output<
  typeof financeRefundActionReceipt
>;
export type SalesRefundProgress = z.output<typeof salesRefundProgress>;
