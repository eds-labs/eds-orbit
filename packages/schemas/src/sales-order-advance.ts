import { z } from "zod";

const eurAmount = z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/);
const sourceReference = z.string().trim().min(1).max(128);

export const salesAdvanceRequestInput = z.strictObject({
  expectedVersion: z.int().positive(),
  required: eurAmount,
});

export const salesOrderAdvanceView = z.strictObject({
  status: z.enum([
    "no_request",
    "held",
    "satisfied",
    "unavailable",
    "revision_changed",
  ]),
  request: z
    .strictObject({
      id: z.uuid(),
      orderVersion: z.int().positive(),
      required: eurAmount,
      currency: z.literal("EUR"),
      profileVersion: z.string().min(1),
    })
    .nullable(),
  previousRequests: z
    .array(
      z.strictObject({
        id: z.uuid(),
        orderVersion: z.int().positive(),
      }),
    )
    .optional(),
  effective: eurAmount.nullable(),
  available: eurAmount.nullable(),
  canRequest: z.boolean(),
  canReadFinance: z.boolean(),
  canWriteFinance: z.boolean(),
});

export type SalesAdvanceRequestInput = z.output<
  typeof salesAdvanceRequestInput
>;
export type SalesOrderAdvanceView = z.output<typeof salesOrderAdvanceView>;

/** Sales identifies the commercial revision while Finance owns its funds and ledger. */
export type SalesAdvanceRequestRef = {
  id: string;
  workspaceId: string;
  projectId: string;
  orderId: string;
  orderVersion: number;
  partnerId: string;
  currency: "EUR";
  requiredMicros: bigint;
  orderGrossMicros: bigint;
  profileVersion: string;
  current: boolean;
  hasFulfillment: boolean;
};

export const financeAdvanceReceiptInput = z.strictObject({
  sourceReference,
  valueDate: z.iso.date(),
  amount: eurAmount,
  currency: z.literal("EUR"),
  existingJournalId: z.uuid().optional(),
});

export const financeAdvanceActionInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("allocate"), requestKey: z.uuid() }),
  z.strictObject({ kind: z.literal("deallocate"), requestKey: z.uuid() }),
  z.strictObject({
    kind: z.literal("reverse"),
    requestKey: z.uuid(),
    valueDate: z.iso.date(),
    reversalReference: sourceReference,
  }),
]);

export const financeAdvanceReceiptView = z.strictObject({
  id: z.uuid(),
  sourceReference,
  valueDate: z.iso.date(),
  amount: eurAmount,
  net: eurAmount,
  tax: eurAmount,
  currency: z.literal("EUR"),
  state: z.enum(["unassigned", "assigned", "reversed"]),
  requestId: z.uuid().nullable(),
  documentNumber: z.string().min(1),
});

export const financeAdvanceDetailView = z.strictObject({
  receipts: z.array(financeAdvanceReceiptView),
});

export type FinanceAdvanceReceiptInput = z.output<
  typeof financeAdvanceReceiptInput
>;
export type FinanceAdvanceActionInput = z.output<
  typeof financeAdvanceActionInput
>;
export type FinanceAdvanceReceiptView = z.output<
  typeof financeAdvanceReceiptView
>;
export type FinanceAdvanceDetailView = z.output<
  typeof financeAdvanceDetailView
>;

const advanceAmounts = z.strictObject({
  net: eurAmount,
  tax: eurAmount,
  gross: eurAmount,
});

const signedEurAmount = z
  .string()
  .regex(/^-?(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/);

/** Commercial invoice totals and the exact native Finance receipt splits. */
export const salesInvoiceAdvanceApplication = z.strictObject({
  profileVersion: z.string().min(1),
  currency: z.literal("EUR"),
  total: advanceAmounts,
  applied: advanceAmounts,
  remaining: advanceAmounts.extend({
    net: signedEurAmount,
    tax: signedEurAmount,
  }),
  sources: z.array(
    z.strictObject({
      receiptId: z.uuid(),
      documentNumber: z.string().min(1),
      valueDate: z.iso.date(),
      applied: advanceAmounts,
    }),
  ),
});

export type SalesInvoiceAdvanceApplication = z.output<
  typeof salesInvoiceAdvanceApplication
>;
