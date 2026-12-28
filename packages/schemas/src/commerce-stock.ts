import { z } from "zod";

const quantity = z.int().min(0).max(2_147_483_647);
const locations = z.array(z.uuid()).max(100).refine(values => new Set(values).size === values.length);
export const commerceStockPolicy = z.strictObject({
  warehouseIds: locations.optional(),
  stockLocationIds: locations.optional(),
  safetyStock: quantity.optional(),
  bufferUnits: quantity.optional(),
  bufferBasisPoints: z.int().min(0).max(10_000).optional(),
  cap: quantity.nullable().optional(),
  priority: z.int().min(0).max(1000).optional(),
});
export const commerceStockRuleInput = z.strictObject({
  articleId: z.uuid().optional(),
  expectedRevision: z.int().nonnegative(),
  policy: commerceStockPolicy,
});
export type CommerceStockPolicy = z.infer<typeof commerceStockPolicy>;

export const commerceStockAvailability = z.strictObject({
  listingId: z.uuid(),
  status: z.enum(["unknown", "blocked", "available"]),
  unitCode: z.string().nullable(),
  allocatedQuantity: z.int().nonnegative(),
  consumedQuantity: z.int().nonnegative(),
  observedQuantity: z.int().nonnegative().nullable(),
  conflictCode: z.enum(["COMMERCE_STOCK_RECONCILIATION_REQUIRED", "STOCK_UNAVAILABLE"]).nullable(),
  publishableQuantity: z.int().nonnegative(),
  stockRevision: z.string(),
  asOf: z.iso.datetime(),
});

const eventBase = z.strictObject({
  allocationId: z.uuid(),
  requestRef: z.string().trim().min(1).max(160),
  expectedRevision: z.int().positive(),
});
export const commerceStockConsumption = eventBase.extend({
  externalOrderId: z.string().trim().min(1).max(160),
  externalLineId: z.string().trim().min(1).max(160),
  quantity: quantity.min(1),
  unitCode: z.string().trim().min(1).max(40),
  sequence: z.int().positive().max(2_147_483_647),
  occurredAt: z.iso.datetime({ offset: true }),
  cancelOfRef: z.string().trim().min(1).max(160).optional(),
});
export const commerceStockPublication = eventBase.extend({
  sequence: z.int().positive().max(2_147_483_647),
  appliedQuantity: quantity,
  platformRevision: z.string().trim().min(1).max(160),
  closedThroughConsumptionSequence: z.int().nonnegative().max(2_147_483_647).optional(),
});
export const commerceStockReconciliation = eventBase.extend({
  publicationSequence: z.int().positive().max(2_147_483_647),
  closedThroughConsumptionSequence: z.int().nonnegative().max(2_147_483_647),
  outcome: z.literal("closed"),
});
export const commerceStockReceipt = z.strictObject({
  id: z.uuid(), allocationId: z.uuid(), revision: z.int().positive(),
  kind: z.enum(["consumption", "publication", "reconciliation"]),
  consumedQuantity: quantity, releasedQuantity: quantity, observedQuantity: quantity.nullable(),
});

export const commerceStockAllocationView = z.strictObject({
  id: z.uuid(), listingId: z.uuid(), unitCode: z.string(), revision: z.int().positive(), quantity,
  consumedQuantity: quantity, releasedQuantity: quantity, observedQuantity: quantity.nullable(),
  validFrom: z.iso.datetime().nullable(), validUntil: z.iso.datetime().nullable(),
  pendingReconciliation: z.boolean(),
});

export const commerceStockReservationView = commerceStockReceipt.extend({
  externalOrderId: z.string(), externalLineId: z.string(), quantity: quantity.min(1),
  cancelOfRef: z.string().optional(), handoffStatus: z.enum(["awaiting_native_handoff", "native_bound"]),
});

export const commerceStockDetail = z.strictObject({
  allocations: z.array(commerceStockAllocationView),
  reservations: z.array(commerceStockReservationView),
});

export const commerceStockHandoff = z.strictObject({
  externalOrderId: z.string().min(1).max(160),
  channelId: z.uuid(),
  lines: z.array(z.strictObject({
    draftLineId: z.uuid(),
    externalLineId: z.string().min(1).max(160),
    listingId: z.uuid(),
    receipts: z.array(z.strictObject({
      allocationId: z.uuid(), receiptId: z.uuid(), receiptRevision: z.int().positive(),
    })).max(50),
  })).max(100),
});
export type CommerceStockHandoff = z.infer<typeof commerceStockHandoff>;
