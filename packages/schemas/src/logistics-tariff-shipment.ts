import { z } from "zod";
import { productOperationIssue } from "./inventory-regulatory.ts";
import { shippingMethodSnapshot } from "./logistics-shipping-master.ts";
import { tariffContext, tariffDecision } from "./logistics-tariffs.ts";

const uuid = z.uuid();
export const shipmentTariffOption = z.strictObject({
  method: shippingMethodSnapshot,
  decision: tariffDecision,
  decisionKey: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .nullable(),
  safetyIssues: z.array(productOperationIssue),
});
export const shippingTariffPreview = z.strictObject({
  evaluatedAt: z.iso.datetime(),
  options: z.array(shipmentTariffOption),
  recommendedMethodId: uuid.nullable(),
  recommendationReason: z
    .enum(["NO_ELIGIBLE_RATE", "RATE_CURRENCY_CONFLICT", "RATE_TIE"])
    .nullable(),
});
export const shippingTariffSnapshot = z.strictObject({
  evaluatedAt: z.iso.datetime(),
  methodId: uuid,
  methodVersion: z.int().positive(),
  decision: tariffDecision,
  context: tariffContext,
  evidence: z.strictObject({
    orderId: uuid.nullable(),
    orderRevision: z.int().positive().nullable(),
    country: z.string().nullable(),
    parcelBasis: z.literal("actual_parcel"),
    channelRevision: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
    safetyRevisions: z.array(
      z.strictObject({
        domain: z.enum(["country", "recall", "transport"]),
        id: uuid,
        revision: z.string(),
      }),
    ),
  }),
});
export type ShipmentTariffOption = z.infer<typeof shipmentTariffOption>;
export type ShippingTariffPreview = z.infer<typeof shippingTariffPreview>;
export type ShippingTariffSnapshot = z.infer<typeof shippingTariffSnapshot>;
