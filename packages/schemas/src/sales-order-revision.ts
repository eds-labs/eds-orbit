import { z } from "zod";
import { selectedPaymentConditions } from "./payment-conditions.ts";
import {
  salesCurrencies,
  salesLineQuantity,
  salesQuantityValue,
} from "./sales-line.ts";
import { salesDeliveryDetails } from "./sales-delivery-details.ts";
import { salesOrderReleaseApprovalHash } from "./sales-order-release.ts";

const identity = z.uuid().toLowerCase();
const revision = z.int().positive().max(2_147_483_647);
const amount = z.string().regex(/^[0-9]{1,14}(?:\.[0-9]{1,6})?$/u);
const canonicalAmount = z.string().regex(/^[0-9]+(?:\.[0-9]{1,6})?$/u);
const reason = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\x00-\x1f\x7f]+$/u);
const deliveryTerms = salesDeliveryDetails.shape.deliveryTerms;
const identityFields = { expectedVersion: revision, reason };

const amendmentLine = z
  .strictObject({
    lineId: identity,
    openQuantity: salesLineQuantity.optional(),
    unitNet: amount.optional(),
  })
  .refine(
    ({ openQuantity, unitNet }) =>
      openQuantity !== undefined || unitNet !== undefined,
  );
const cancellationLine = z.strictObject({
  lineId: identity,
  quantity: salesLineQuantity,
});
function uniqueLines(lines: ReadonlyArray<{ lineId: string }>) {
  return new Set(lines.map(({ lineId }) => lineId)).size === lines.length;
}

const amendment = z.strictObject({
  ...identityFields,
  kind: z.literal("amendment"),
  lines: z.array(amendmentLine).max(100).refine(uniqueLines),
  paymentMethodId: identity.nullable().optional(),
  paymentTermId: identity.nullable().optional(),
  deliveryTerms: deliveryTerms.optional(),
});
const cancellation = z.strictObject({
  ...identityFields,
  kind: z.literal("cancellation"),
  lines: z.array(cancellationLine).min(1).max(100).refine(uniqueLines),
});
const approval = {
  approvalHash: salesOrderReleaseApprovalHash,
  externalKey: identity,
  confirmed: z.literal(true),
};
export const salesOrderRevisionInput = z.discriminatedUnion("kind", [
  amendment,
  cancellation,
]);
export const salesOrderRevisionApproval = z.discriminatedUnion("kind", [
  amendment.extend(approval),
  cancellation.extend(approval),
]);

const quantities = z.strictObject({
  ordered: salesQuantityValue,
  open: salesQuantityValue,
  reserved: salesQuantityValue,
  delivered: salesQuantityValue,
  canceled: salesQuantityValue,
  unitNet: canonicalAmount,
});
const conditions = z.strictObject({
  paymentConditions: selectedPaymentConditions.optional(),
  deliveryTerms,
});
const totals = z.strictObject({
  net: canonicalAmount,
  tax: canonicalAmount,
  gross: canonicalAmount,
});
export const salesOrderRevisionChange = z.strictObject({
  expectedVersion: revision,
  previousRevision: revision,
  revision,
  kind: z.enum(["amendment", "cancellation"]),
  reason,
  currency: salesCurrencies,
  lines: z
    .array(
      z.strictObject({
        lineId: identity,
        description: z.string(),
        unit: z.string().optional(),
        before: quantities,
        after: quantities,
        reservationReleased: salesQuantityValue,
      }),
    )
    .max(100),
  beforeConditions: conditions,
  afterConditions: conditions,
  beforeTotals: totals,
  afterTotals: totals,
});
export const salesOrderRevisionPreviewView = salesOrderRevisionChange.extend({
  approvalHash: salesOrderReleaseApprovalHash,
});
export const salesOrderRevisionRecordedChange = salesOrderRevisionChange.extend(
  {
    actorName: z.string().trim().min(1).max(200).optional(),
  },
);
export const salesOrderRevisionView = salesOrderRevisionRecordedChange.extend({
  id: identity,
  createdAt: z.iso.datetime(),
});
export const salesOrderRevisionListQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
export const salesOrderRevisionListView = z.strictObject({
  items: z.array(salesOrderRevisionView),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});

export type SalesOrderRevisionInput = z.output<typeof salesOrderRevisionInput>;
export type SalesOrderRevisionPreview = z.output<
  typeof salesOrderRevisionPreviewView
>;
export type SalesOrderRevision = z.output<typeof salesOrderRevisionView>;
export type SalesOrderRevisionList = z.output<
  typeof salesOrderRevisionListView
>;
