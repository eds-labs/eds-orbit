import { z } from "zod";
import { salesOrderDraftAddress, salesOrderDraftCurrency } from "./sales-order-draft.ts";

const reference = z.string().trim().min(1).max(160).regex(/^[^\x00-\x1f\x7f]+$/u);
const identity = reference.refine((value) => !/\s/u.test(value), "Identifiers must not contain whitespace");
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f]+$/u);
const uuid = z.uuid().toLowerCase();
const decimal = z.string().regex(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/);
const quantity = decimal.refine((value) => /[1-9]/.test(value), "Quantity must be positive");
const revision = z.int().positive().max(2_147_483_647);
const amount = z.strictObject({ net: decimal, tax: decimal, gross: decimal });
const discount = z.strictObject({ kind: z.enum(["discount", "voucher"]), net: decimal, reference: reference.optional() });
const channelReference = z.strictObject({
  externalProductId: reference.optional(),
  externalVariantId: reference.optional(),
  externalListingId: reference.optional(),
  externalSku: reference.optional(),
  listingId: uuid.optional(),
  articleNumber: reference.optional(),
}).refine((value) => Object.keys(value).length > 0, "A catalog reference is required");

const receiptRef = z.strictObject({ allocationId: uuid, receiptId: uuid, receiptRevision: revision });
export const commerceOrderLine = z.strictObject({
  externalLineId: identity,
  article: channelReference,
  quantity,
  unitCode: text(40),
  unitNet: decimal,
  taxClassRef: reference.optional(),
  taxBasisPoints: z.int().min(0).max(10_000),
  amounts: amount,
  discounts: z.array(discount).max(8).default([]),
  stock: z.array(receiptRef).max(50).default([]),
});
const customer = z.strictObject({
  kind: z.enum(["business", "consumer", "guest"]),
  externalCustomerId: reference.optional(),
  name: text(200),
  email: z.email().max(254).optional(),
  companyName: text(200).optional(),
  vatId: text(40).optional(),
});
export const commerceOrderImport = z.strictObject({
  schemaRevision: z.literal(1),
  externalOrderId: identity,
  externalOrderNumber: reference,
  sourceRevision: identity,
  sequence: revision,
  orderedAt: z.iso.datetime({ offset: true }),
  currency: salesOrderDraftCurrency,
  customer,
  billingAddress: salesOrderDraftAddress,
  shippingAddress: z.union([salesOrderDraftAddress, z.literal("billing")]),
  destination: z.enum(["delivery", "pickup"]).default("delivery"),
  shippingMethodRef: reference.optional(),
  paymentMethodRef: reference.optional(),
  payment: z.strictObject({
    reference,
    state: z.enum(["paid", "pending", "refunded", "disputed"]),
    amount: decimal,
    currency: salesOrderDraftCurrency,
    observedAt: z.iso.datetime({ offset: true }),
  }).optional(),
  lines: z.array(commerceOrderLine).min(1).max(100)
    .refine((lines) => new Set(lines.map(({ externalLineId }) => externalLineId)).size === lines.length, "Duplicate line reference")
    .refine((lines) => {
      const receipts = lines.flatMap(({ stock }) => stock.map(({ receiptId }) => receiptId));
      return new Set(receipts).size === receipts.length;
    }, "Duplicate stock receipt"),
  shipping: amount,
  totals: amount,
  discounts: z.array(discount).max(8).default([]),
});
export type CommerceOrderImport = z.infer<typeof commerceOrderImport>;

export const commerceOrderPolicy = z.strictObject({
  enabled: z.boolean().default(false),
  inventoryAuthority: z.enum(["orbit", "channel_claim"]).default("orbit"),
  createBusiness: z.boolean().default(false),
  createConsumer: z.boolean().default(false),
  createGuest: z.boolean().default(false),
});
export const commerceOrderPolicyInput = commerceOrderPolicy.extend({ expectedRevision: z.int().nonnegative() });
export const commerceOrderMappingInput = z.strictObject({
  kind: z.enum(["shipping", "payment", "customer"]),
  externalRef: reference,
  targetId: uuid,
  expectedRevision: z.int().nonnegative(),
});
export const commerceOrderIssue = z.strictObject({ code: z.string(), externalLineId: reference.optional() });
export const commerceOrderReceipt = z.strictObject({
  id: uuid,
  orderRef: uuid,
  sourceRevision: reference,
  sequence: revision,
  version: revision,
  acceptedAt: z.iso.datetime(),
  status: z.enum(["accepted", "needs_review", "draft_created", "failed", "superseded"]),
  orderId: uuid.nullable(),
  reviewId: uuid.nullable(),
  issues: z.array(commerceOrderIssue),
});
export const commerceOrderStatus = z.strictObject({
  receipt: commerceOrderReceipt,
  externalOrderNumber: reference,
  salesStatus: z.string().nullable(),
  reservationStatus: z.enum(["native", "awaiting_handoff", "bound"]).nullable(),
  lines: z.array(z.strictObject({ externalLineId: reference, draftLineId: uuid, orderLineId: uuid.nullable() })),
});
