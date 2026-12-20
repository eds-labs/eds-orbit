import { z } from "zod";

export const stockOperationId = z.uuid().toLowerCase();
const maximum = 1_000_000;
const quantity = z.int().positive().max(maximum);
const version = z.int().positive();
const reason = z.string().trim().min(1).max(500);
const previewToken = z.string().regex(/^[a-f0-9]{64}$/);
export const stockTransferStatus = z.enum([
  "draft",
  "dispatched",
  "partially_received",
  "received",
  "canceled",
  "returned",
]);
const mode = z.enum(["direct", "transit"]);
export const stockTransferInput = z.strictObject({
  mode,
  sourceItemId: stockOperationId,
  destinationItemId: stockOperationId,
  sourceTraceId: stockOperationId.optional(),
  quantity,
  reason,
});
const commit = { requestId: stockOperationId, previewToken };
export const stockTransferCommit = stockTransferInput.extend(commit);
export const stockTransferAction = z.strictObject({
  requestId: stockOperationId,
  version,
  reason,
});
export const stockTransferQuantityAction = stockTransferAction.extend({
  quantity,
});
export const stockTransferQuery = z.strictObject({
  articleId: stockOperationId.optional(),
  cursor: stockOperationId.optional(),
});
export const stockTransfer = z.object({
  id: stockOperationId,
  articleId: stockOperationId,
  sourceItemId: stockOperationId,
  destinationItemId: stockOperationId,
  sourceTraceId: stockOperationId.nullable(),
  quantity,
  dispatched: z.int().nonnegative(),
  received: z.int().nonnegative(),
  returned: z.int().nonnegative(),
  version,
  status: stockTransferStatus,
  reason,
  createdAt: z.iso.datetime(),
  mode,
});
export const stockTransferList = z.object({
  items: z.array(stockTransfer),
  nextCursor: stockOperationId.nullable(),
  transitQuantity: z.int().nonnegative().nullable(),
});
export const stockTransferPreview = z.object({
  previewToken,
  sourceAvailable: z.int().nonnegative(),
  sourceVersion: version,
  destinationVersion: version,
});
export const stockTransferResult = z.object({
  transfer: stockTransfer,
  movementIds: z.array(stockOperationId),
  traceIds: z.array(stockOperationId),
});
export const stockCorrectionInput = z.strictObject({
  delta: z
    .int()
    .min(-maximum)
    .max(maximum)
    .refine((value) => value !== 0),
  reason,
  traceId: stockOperationId.optional(),
  reversesMovementId: stockOperationId.optional(),
});
export const stockCorrectionCommit = stockCorrectionInput.extend(commit);
export const stockCorrectionPreview = z.object({
  previewToken,
  currentQuantity: z.int().nonnegative(),
  resultQuantity: z.int().nonnegative(),
  version,
});
export const stockCorrectionResult = z.object({
  movementId: stockOperationId,
  traceIds: z.array(stockOperationId),
  resultQuantity: z.int().nonnegative(),
});
export type StockTransfer = z.infer<typeof stockTransfer>;
export type StockTransferInput = z.infer<typeof stockTransferInput>;
export type StockTransferCommit = z.infer<typeof stockTransferCommit>;
export type StockTransferPreview = z.infer<typeof stockTransferPreview>;
export type StockTransferResult = z.infer<typeof stockTransferResult>;
export type StockTransferList = z.infer<typeof stockTransferList>;
export type StockTransferAction = z.infer<typeof stockTransferAction>;
export type StockTransferQuantityAction = z.infer<
  typeof stockTransferQuantityAction
>;
export type StockCorrectionInput = z.infer<typeof stockCorrectionInput>;
export type StockCorrectionCommit = z.infer<typeof stockCorrectionCommit>;
export type StockCorrectionPreview = z.infer<typeof stockCorrectionPreview>;
export type StockCorrectionResult = z.infer<typeof stockCorrectionResult>;
