import { z } from "zod";
import { shippingProfileQuote } from "./logistics-shipping-profiles.ts";

const id = z.uuid();
const money = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/u),
  amount: z.string().regex(/^-?\d+(?:\.\d{1,6})?$/u),
});

export const shipmentInternalEstimate = shippingProfileQuote
  .pick({
    currency: true,
    basis: true,
    profileId: true,
    revisionId: true,
    version: true,
    status: true,
    total: true,
    reason: true,
  })
  .extend({ evaluatedAt: z.iso.datetime(), ruleRevisions: z.array(id) });

export const shipmentCostView = z.strictObject({
  shipmentId: id,
  shipmentReference: z.string(),
  deliveryId: id,
  orderIds: z.array(id),
  orderReferences: z.array(z.strictObject({ id, reference: z.string() })),
  channelId: id.nullable(),
  carrier: z.string(),
  methodId: id.nullable(),
  packagingId: id.nullable(),
  cancelled: z.boolean(),
  estimate: shipmentInternalEstimate.nullable(),
  actual: money
    .extend({
      source: z.enum(["carrier_booking", "manual_handover"]),
      basis: z.enum(["net", "gross"]).nullable(),
      observedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  packaging: money
    .extend({
      source: z.literal("confirmed_packaging"),
      observedAt: z.iso.datetime(),
    })
    .nullable(),
  transportVariance: money.nullable(),
});

export const shipmentCostQuery = z.strictObject({
  orderId: id.optional(),
  carrier: z.string().min(1).max(64).optional(),
  methodId: id.optional(),
  channelId: id.optional(),
  page: z.coerce.number().int().positive().max(10_000).default(1),
});

export const shipmentCostList = z.strictObject({
  items: z.array(shipmentCostView),
  nextPage: z.number().nullable(),
  customerFreight: z
    .strictObject({
      orderId: id,
      currency: money.shape.currency,
      net: money.shape.amount,
      tax: money.shape.amount,
      gross: money.shape.amount,
    })
    .nullable(),
});
