import { z } from "zod";
import { saleTransportContext } from "./customer-shipping.ts";
import { salesOrderDraftAddress } from "./sales-order-draft.ts";

const id = z.uuid().toLowerCase();
const text = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\x00-\x1f\x7f]+$/u);
const ref = text(160);
const money = z.string().regex(/^(0|[1-9]\d{0,14})(\.\d{1,6})?$/u);
const currency = z.string().regex(/^[A-Z]{3}$/u);
const revision = z.int().positive().max(2147483647);
const dateTime = z.iso.datetime({ offset: true });
const sequence = {
  sourceRevision: ref,
  sequence: revision,
  occurredAt: dateTime,
};
const identity = { ...sequence, externalRef: ref };
const order = { ...identity, orderRef: id };
const position = z.strictObject({ externalLineId: ref, quantity: money.refine(v => /[1-9]/u.test(v)) });
const returnPosition = position.extend({ shipmentRef: id.optional() });
const amount = { amount: money, currency, settlementRef: ref.optional() };

export const lifecycleKinds = z.enum(["method", "payment", "fee", "refund", "cancellation", "return"]);
export const lifecycleInput = {
  method: z.strictObject({ ...identity, method: z.enum(["shipping", "payment"]), name: text(120), available: z.boolean() }),
  payment: z.strictObject({ ...order, ...amount, status: z.enum(["pending", "authorized", "paid", "failed", "reversed"]), methodRef: ref.optional() }),
  fee: z.strictObject({
    ...identity, ...amount, orderRef: id.optional(), settlementRef: ref, feeType: z.enum(["commission", "service", "payment", "shipping", "other"]),
    effect: z.enum(["charge", "reversal"]), originalRef: ref.optional(), tax: money.optional(), gross: money.optional(), netPayout: money.optional(),
  }).refine(v => v.effect !== "reversal" || Boolean(v.originalRef), { path: ["originalRef"] }),
  refund: z.strictObject({
    ...order, ...amount, paymentRef: ref, returnRef: id.optional(), status: z.enum(["pending", "refunded", "failed", "reversed"]),
  }),
  cancellation: z.strictObject({
    ...order, reason: text(280), lines: z.array(position).min(1).max(100).refine(rows =>
      new Set(rows.map(row => row.externalLineId)).size === rows.length).optional(),
  }),
  return: z.strictObject({
    ...order, reason: text(250), status: z.enum(["requested", "in_transit", "received", "refused", "withdrawn"]).default("requested"),
    handling: z.enum(["inspect", "replacement_requested", "credit_requested"]).default("inspect"),
    lines: z.array(returnPosition).min(1).max(100).refine(rows =>
      new Set(rows.map(row => JSON.stringify([row.externalLineId, row.shipmentRef]))).size === rows.length),
  }),
} as const;

export const lifecycleStream = z.enum(["shipping_methods", "payment_methods", "shipments", "payments", "fees", "refunds", "cancellations", "returns"]);
export const lifecycleReceipt = z.strictObject({
  id, objectRef: id, orderRef: id.nullable(), externalRef: ref, kind: lifecycleKinds,
  sourceRevision: ref, sequence: revision, version: revision,
  status: z.enum(["accepted", "needs_review", "applied", "rejected", "superseded"]),
  issueCode: z.string().nullable(), acceptedAt: z.iso.datetime(),
});

export const lifecycleMethodDecision = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  enabled: z.boolean().default(true),
  receiptId: id.optional(),
  targetId: id,
  paymentTermId: id.optional(),
  validFrom: z.iso.date().optional(),
  validUntil: z.iso.date().optional(),
  standard: z.boolean().default(false),
}).refine(v => !v.validFrom || !v.validUntil || v.validFrom <= v.validUntil, { path: ["validUntil"] });

export const lifecycleMethodView = z.strictObject({
  externalRef: ref, version: revision, targetId: id, targetVersion: z.int().nullable(),
  active: z.boolean(), enabled: z.boolean(), paymentTermId: id.nullable(), paymentTermVersion: z.int().nullable(), validFrom: z.iso.date().nullable(), validUntil: z.iso.date().nullable(), standard: z.boolean(),
});

export const lifecycleQuoteInput = z.strictObject({
  orderRef: id, methodRef: ref.optional(), currency,
  destination: salesOrderDraftAddress.optional(),
});
export const lifecycleQuote = z.strictObject({
  methodId: id, mappingRevision: revision, methodVersion: revision,
  currency, net: money, tax: money, gross: money, expiresAt: z.iso.datetime(),
});

export const lifecycleParcel = z.strictObject({
  deliveryRef: id, shipmentRef: id, parcelRef: id, externalShipmentRef: z.string().nullable(),
  state: z.enum(["planned", "booked", "shipped", "delivered", "cancelled"]),
  carrier: z.string().nullable(), trackingNumber: z.string().nullable(), trackingStatus: z.string().nullable(),
  shippedAt: z.iso.datetime().nullable(), deliveredAt: z.iso.datetime().nullable(),
  lines: z.array(position),
});
export const lifecycleShipments = z.strictObject({
  orderRef: id, readiness: z.string().nullable(), fulfillment: z.enum(["none", "partial", "complete"]),
  items: z.array(lifecycleParcel),
});
export const lifecycleReported = z.strictObject({
  receipt: lifecycleReceipt, occurredAt: dateTime, reportedStatus: z.string().nullable(),
  amount: money.nullable(), currency: currency.nullable(), settlementRef: ref.nullable(),
  nativeStatus: z.string().nullable(),
  paymentMethodRef: ref.optional(),
  fee: z.strictObject({
    type: z.enum(["commission", "service", "payment", "shipping", "other"]),
    effect: z.enum(["charge", "reversal"]), originalRef: ref.optional(),
    tax: money.optional(), gross: money.optional(), netPayout: money.optional(),
  }).optional(),
  refund: z.strictObject({ paymentRef: ref, returnRef: id.optional() }).optional(),
  method: z.strictObject({ kind: z.enum(["shipping", "payment"]), name: text(120), available: z.boolean() }).optional(),
  returns: z.array(z.strictObject({ returnRef: id, state: z.string(), receivedAt: z.iso.datetime().nullable(),
    received: z.int().nonnegative(), disposed: z.int().nonnegative(), replacements: z.int().nonnegative(),
  })).optional(),
});
export const lifecycleDecision = z.strictObject({
  expectedVersion: revision, confirmed: z.literal(true), reason: text(250),
  outcome: z.enum(["confirm", "reject"]), nativeRef: id.optional(), expectedOrderVersion: revision.optional(),
  returnTransport: saleTransportContext.optional(),
});
export type LifecycleKind = z.infer<typeof lifecycleKinds>;
export type LifecycleDecision = z.infer<typeof lifecycleDecision>;
export type LifecycleRecord = { [K in LifecycleKind]: { kind: K; input: z.infer<(typeof lifecycleInput)[K]> } }[LifecycleKind];
