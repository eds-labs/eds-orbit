import { z } from "zod";

export const countId = z.uuid().toLowerCase();
export const countKind = z.enum(["scheduled", "cycle"]);
export const countStatus = z.enum(["planned", "counting", "review", "closed"]);
export const countReason = z.string().trim().min(1).max(500).refine((value) => !value.includes("\0"));
const quantity = z.int().min(0).max(2_147_483_647);
const frequency = z.int().min(1).max(365);
const version = z.int().positive();
export const createCount = z.strictObject({
  requestId: countId,
  warehouseId: countId,
  kind: countKind,
  scheduledOn: z.iso.date(),
  frequencyDays: frequency.optional(),
  blind: z.boolean(),
  assigneeId: z.string().trim().min(1).max(200).optional(),
  itemIds: z.array(countId).min(1).max(50).refine((ids) => new Set(ids).size === ids.length),
  reason: countReason,
}).refine(({ kind, frequencyDays }) => kind === "cycle" || frequencyDays === undefined, { path: ["frequencyDays"] });
export const countAction = z.strictObject({ requestId: countId, version, reason: countReason });
export const observeCount = countAction.extend({
  lines: z.array(z.strictObject({ id: countId, onHand: quantity, inspectionOnHand: quantity }))
    .min(1).max(250).refine((lines) => new Set(lines.map(({ id }) => id)).size === lines.length),
});
export const reassignCount = countAction.extend({
  assigneeId: z.string().trim().min(1).max(200),
});
export const countQuery = z.strictObject({
  warehouseId: countId.optional(),
  articleId: countId.optional(),
  cursor: countId.optional(),
});
export const countSummary = z.object({
  id: countId,
  warehouseId: countId,
  kind: countKind,
  status: countStatus,
  scheduledOn: z.iso.date(),
  frequencyDays: frequency.nullable(),
  countedAsOf: z.iso.datetime().nullable(),
  blind: z.boolean(),
  assigneeId: z.string(),
  version,
  round: z.int().nonnegative(),
  reason: countReason,
  createdAt: z.iso.datetime(),
});
export const countLine = z.object({
  id: countId,
  itemId: countId,
  articleId: countId,
  location: z.string(),
  traceId: countId.nullable(),
  lotCode: z.string().nullable(),
  serial: z.string().nullable(),
  expectedOnHand: quantity.nullable(),
  expectedInspectionOnHand: quantity.nullable(),
  observedOnHand: quantity.nullable(),
  observedInspectionOnHand: quantity.nullable(),
  movementId: countId.nullable(),
});
export const countHistoryEntry = z.object({
  action: z.enum(["create", "start", "observe", "recount", "reassign", "approve"]),
  actorId: z.string(),
  at: z.iso.datetime(),
  reason: countReason,
  round: z.int().nonnegative(),
  lines: z.array(countLine).optional(),
});
export const countSession = countSummary.extend({
  lines: z.array(countLine),
  history: z.array(countHistoryEntry),
});
export const countList = z.object({ items: z.array(countSummary), nextCursor: countId.nullable() });
export type CountSession = z.infer<typeof countSession>;
export type CountList = z.infer<typeof countList>;
export type CountSummary = z.infer<typeof countSummary>;
export type CreateCountInput = z.infer<typeof createCount>;
export type CountActionInput = z.infer<typeof countAction>;
export type ObserveCountInput = z.infer<typeof observeCount>;
export type ReassignCountInput = z.infer<typeof reassignCount>;
