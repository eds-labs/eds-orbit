import { z } from "zod";

export const inventoryCommerceTarget = z.strictObject({
  articleId: z.uuid().toLowerCase(),
  warehouseId: z.uuid().toLowerCase(),
});

const availabilityFilters = inventoryCommerceTarget.extend({
  channelId: z.string().trim().min(1).max(200).optional(),
  cursor: z.uuid().toLowerCase().optional(),
});

export const inventoryAvailabilityInput = availabilityFilters.extend({
  limit: z.int().min(1).max(100).optional(),
});

export const inventoryAvailabilityQuery = availabilityFilters.extend({
  limit: z.coerce.number<string>().int().min(1).max(100).optional(),
});

const quantity = z.int().nonnegative();
export const inventoryAvailabilityReason = z.enum([
  "ARTICLE_NOT_OPERATIONAL",
  "ARTICLE_SALE_DISABLED",
  "ARTICLE_STOCK_DISABLED",
  "WAREHOUSE_UNSUPPORTED",
  "WAREHOUSE_INACTIVE",
  "BASE_UNIT_REQUIRED",
  "NO_STOCK_POSITIONS",
  "NO_ELIGIBLE_QUANTITY",
]);

export const inventoryAvailabilitySnapshot = inventoryCommerceTarget.extend({
  version: z.literal(1),
  projectId: z.uuid(),
  asOf: z.iso.datetime(),
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
  baseUnitCode: z.string().nullable(),
  availableQuantity: quantity,
  reasons: z.array(inventoryAvailabilityReason),
  channel: z.strictObject({
    status: z.literal("unsupported"),
    reason: z.enum(["CHANNEL_REQUIRED", "CHANNEL_POLICY_UNAVAILABLE"]),
  }),
  positions: z
    .array(
      z.strictObject({
        positionId: z.uuid(),
        stockLocationId: z.uuid(),
        availableQuantity: quantity,
      }),
    )
    .max(100),
  nextCursor: z.uuid().nullable(),
});

export type InventoryAvailabilityInput = z.infer<
  typeof inventoryAvailabilityInput
>;
export type InventoryAvailabilitySnapshot = z.infer<
  typeof inventoryAvailabilitySnapshot
>;
export type InventoryAvailabilityReason = z.infer<
  typeof inventoryAvailabilityReason
>;
