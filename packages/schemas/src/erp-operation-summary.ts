import { z } from "zod";

export const inventoryOperationSummary = z.strictObject({
  activeWarehouses: z.int().nonnegative(),
  stockedPositions: z.int().nonnegative(),
  reservedPositions: z.int().nonnegative(),
  blockedPositions: z.int().nonnegative(),
});

export const logisticsOperationSummary = z.strictObject({
  awaitingDispatch: z.int().nonnegative(),
  inTransit: z.int().nonnegative(),
  openReturns: z.int().nonnegative(),
});

export type InventoryOperationSummary = z.infer<
  typeof inventoryOperationSummary
>;
export type LogisticsOperationSummary = z.infer<
  typeof logisticsOperationSummary
>;
