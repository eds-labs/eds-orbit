import { z } from "zod";
import { salesLineQuantity } from "./sales-line.ts";

const lines = z
  .array(
    z.strictObject({
      lineId: z.uuid(),
      quantity: salesLineQuantity,
    }),
  )
  .min(1)
  .max(100)
  .refine(
    (selection) =>
      new Set(selection.map(({ lineId }) => lineId.toLowerCase())).size ===
      selection.length,
  );
const previewToken = z.string().regex(/^[0-9a-f]{64}$/);

export const salesPickListPreviewInput = z.strictObject({
  lines: lines.optional(),
});
export const salesPickListConfirmInput = salesPickListPreviewInput.extend({
  requestId: z.uuid(),
  previewToken,
});

const pickPosition = z.strictObject({
  lineId: z.uuid(),
  lineNo: z.int().positive(),
  itemId: z.uuid(),
  articleId: z.uuid(),
  sku: z.string(),
  itemTitle: z.string(),
  quantity: z.string(),
  unitCode: z.string(),
  traceId: z.uuid().nullable(),
  lotNumber: z.string().nullable(),
  serialNumber: z.string().nullable(),
  expiryDate: z.iso.date().nullable(),
});

const pickGroup = z.strictObject({
  warehouseId: z.uuid(),
  warehouseCode: z.string(),
  warehouseName: z.string(),
  binId: z.uuid(),
  binCode: z.string(),
  positions: z.array(pickPosition),
});

export const salesPickListPreviewView = z.strictObject({
  orderId: z.uuid(),
  previewToken,
  lines: z.array(z.strictObject({ lineId: z.uuid(), quantity: z.string() })),
  groups: z.array(pickGroup),
});
export const salesPickListConfirmView = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  plan: salesPickListPreviewView,
});
export type SalesPickListPreview = z.infer<typeof salesPickListPreviewView>;
export type SalesPickListConfirmation = z.infer<
  typeof salesPickListConfirmView
>;

export const salesPickLockCancelInput = z.strictObject({
  confirmationId: z.uuid().toLowerCase(),
});

export const salesPickLockView = z.strictObject({
  active: z.strictObject({
    id: z.uuid(),
    lines,
  }).nullable(),
  canCancel: z.boolean(),
});

export type SalesPickLockView = z.output<typeof salesPickLockView>;
