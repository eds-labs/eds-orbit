import { z } from "zod";

const micros = z.string().regex(/^-?\d+$/);

export const salesInvoiceSettlementStatus = z.enum([
  "not_posted",
  "not_required",
  "unavailable",
  "unpaid",
  "partially_paid",
  "paid",
  "corrected",
]);

/** Amounts are allocations in the invoice currency, including reversed entries. */
export const salesInvoiceSettlementPayment = z.strictObject({
  id: z.uuid(),
  bookedOn: z.iso.date(),
  amountMicros: micros,
  voidedAt: z.iso.datetime().nullable(),
});

export const salesInvoiceSettlement = z.discriminatedUnion("status", [
  z.strictObject({
    status: salesInvoiceSettlementStatus.extract([
      "not_posted",
      "not_required",
      "unavailable",
    ]),
    canRecordPayment: z.literal(false),
  }),
  z.strictObject({
    status: salesInvoiceSettlementStatus.extract([
      "unpaid",
      "partially_paid",
      "paid",
      "corrected",
    ]),
    financeInvoiceId: z.uuid(),
    currency: z.string(),
    totalMicros: micros,
    openAmountMicros: micros.nullable(),
    payments: z.array(salesInvoiceSettlementPayment),
    canRecordPayment: z.boolean(),
  }),
]);

export type SalesInvoiceSettlement = z.output<typeof salesInvoiceSettlement>;
export type SalesInvoiceSettlementPayment = z.output<
  typeof salesInvoiceSettlementPayment
>;
