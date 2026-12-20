import { z } from "zod";

export const inventoryValuationReadiness = z.object({
  status: z.literal("unvalued"),
  method: z.null(),
  value: z.null(),
  currency: z.null(),
  reason: z.literal("valuation_policy_approval_required"),
  receiptCostEvidence: z.enum(["available", "missing", "unavailable"]),
  fxEvidence: z.literal("not_evaluated"),
});

export type InventoryValuationReadiness = z.infer<typeof inventoryValuationReadiness>;
