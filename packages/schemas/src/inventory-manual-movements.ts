import { z } from "zod";

const id = z.uuid().toLowerCase();
const externalKey = z.string().trim().min(1).max(160);
const previewToken = z.string().regex(/^[a-f0-9]{64}$/);
export const stockTraceCode = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\0]+$/);
const actualQuantity = z.int().positive().max(1_000_000);
const expectedQuantity = z.int().nonnegative().max(1_000_000);
const quantities = { expectedQuantity, actualQuantity };
const movement = {
  ...quantities,
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[^\0]+$/),
};
const receipt = z.strictObject({
  ...movement,
  kind: z.literal("receipt"),
  lotCode: stockTraceCode.optional(),
  expiresOn: z.iso.date().optional(),
  serial: stockTraceCode.optional(),
});
const withdrawal = z.strictObject({
  ...movement,
  kind: z.literal("withdrawal"),
  traceId: id.optional(),
});
export const manualMovementInput = z.discriminatedUnion("kind", [
  receipt,
  withdrawal,
]);
export const manualMovementCommit = z.discriminatedUnion("kind", [
  receipt.extend({ externalKey, previewToken }),
  withdrawal.extend({ externalKey, previewToken }),
]);
const summary = {
  ...quantities,
  discrepancy: z.int(),
  traceIds: z.array(id),
};
const location = {
  warehouseId: id,
  warehouseCode: z.string(),
  locationId: id,
  locationCode: z.string(),
  zone: z.string().nullable(),
};
export const manualMovementDetails = z.object({ ...summary, ...location });
export const manualMovementPreviewView = manualMovementDetails.extend({
  itemId: id,
  available: z.int().nonnegative(),
  previewToken,
});
export const manualMovementResult = z.object({ ...summary, movementId: id });

export type ManualMovementInput = z.infer<typeof manualMovementInput>;
export type ManualMovementCommit = z.infer<typeof manualMovementCommit>;
export type ManualMovementPreview = z.infer<typeof manualMovementPreviewView>;
export type ManualMovementResult = z.infer<typeof manualMovementResult>;
export type ManualMovementDetails = z.infer<typeof manualMovementDetails>;
