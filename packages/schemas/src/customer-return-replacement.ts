import { z } from "zod";
import { salesLineQuantity, salesQuantityValue } from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const quantity = z.int().positive().max(1_000_000);
const remaining = z.int().nonnegative().max(1_000_000);
const reason = z.string().trim().min(1).max(500);
const reference = z.string();
const unitCode = z.string().nullable();
const resolution = z.enum(["replacement_only", "replacement_and_correction"]);
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);

export const customerReplacementProposal = z.strictObject({
  dispositionLineId: uuid,
  quantity,
  reason,
  resolution,
});

export const customerReplacementPreview = customerReplacementProposal.extend({
  approvalHash,
  originalOrderId: uuid,
  originalOrderReference: reference,
  financialConflict: z.boolean(),
});

export const customerReplacementApproval = customerReplacementProposal.extend({
  requestId: uuid,
  approvalHash,
  confirmed: z.literal(true),
});

export const customerReplacementFulfillment = z.strictObject({
  orderReference: reference,
  unitCode,
  orderedQuantity: salesLineQuantity,
  reservedQuantity: salesQuantityValue,
  deliveredQuantity: salesQuantityValue,
  openQuantity: salesQuantityValue,
  shortageQuantity: salesQuantityValue.nullable(),
  deliveries: z.array(z.strictObject({ id: uuid, reference })),
});

export const customerReplacement = z.strictObject({
  id: uuid,
  returnCaseId: uuid,
  returnReference: reference.optional(),
  dispositionLineId: uuid,
  originalOrderId: uuid,
  originalOrderReference: reference,
  originalOrderLineId: uuid,
  originalOrderRevision: z.int().positive(),
  originalDeliveryId: uuid,
  replacementOrderId: uuid,
  replacementOrderLineId: uuid,
  quantity,
  unitCode,
  resolution,
  approvedAt: z.iso.datetime(),
  reason: reason.optional(),
  fulfillment: customerReplacementFulfillment.nullable(),
});

export const customerReplacementContext = z.strictObject({
  canApprove: z.boolean(),
  canCombine: z.boolean(),
  eligible: z.array(
    z.strictObject({
      dispositionLineId: uuid,
      lineId: uuid,
      description: z.string(),
      unitCode,
      inspectedQuantity: quantity,
      inspectionResult: z.enum(["good", "defective"]).optional(),
      inspectedAt: z.iso.datetime().optional(),
      availableQuantity: remaining,
    }),
  ),
  approvals: z.array(customerReplacement),
});

export type CustomerReplacementProposal = z.output<
  typeof customerReplacementProposal
>;
export type CustomerReplacementPreview = z.output<
  typeof customerReplacementPreview
>;
export type CustomerReplacementApproval = z.output<
  typeof customerReplacementApproval
>;
export type CustomerReplacementFulfillment = z.output<
  typeof customerReplacementFulfillment
>;
export type CustomerReplacement = z.output<typeof customerReplacement>;
export type CustomerReplacementContext = z.output<
  typeof customerReplacementContext
>;
