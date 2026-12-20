import { z } from "zod";

export const planningId = z.uuid().toLowerCase();
const count = z.int().min(0).max(2_147_483_647);
const positive = count.min(1);
const persistedPolicy = {
  minimum: count,
  reorderPoint: count,
  maximum: positive,
  safetyStock: count,
  minimumOrder: positive,
  multiple: positive,
  orderLot: positive.nullable(),
  salesWindowDays: z.int().min(1).max(365),
};
export const planningPolicyInput = z
  .strictObject({
    ...persistedPolicy,
    orderLot: persistedPolicy.orderLot.optional(),
    version: count,
  })
  .superRefine((policy, context) => {
    for (const [condition, field, message] of [
      [
        policy.safetyStock > policy.minimum,
        "safetyStock",
        "Safety stock cannot exceed the minimum",
      ],
      [
        policy.minimum > policy.reorderPoint,
        "minimum",
        "Minimum cannot exceed the reorder point",
      ],
      [
        policy.reorderPoint > policy.maximum,
        "reorderPoint",
        "Reorder point cannot exceed the maximum target",
      ],
    ] as const) {
      if (condition)
        context.addIssue({ code: "custom", path: [field], message });
    }
  });
export const planningPolicy = z.object({
  ...persistedPolicy,
  unitCode: z.string(),
  version: positive,
});
export const planningInbound = z.object({
  normal: z.int().nonnegative(),
  replacement: z.int().nonnegative(),
  undated: z.int().nonnegative(),
  unassigned: z.int().nonnegative(),
});
export const planningSales = z.object({
  unreserved: z.number().nonnegative(),
  sold: z.number().nonnegative(),
  returned: z.number().nonnegative(),
});
export const planningProposal = z.object({
  id: planningId,
  quantity: positive,
  unitCode: z.string(),
  status: z.enum(["open", "dismissed", "accepted"]),
  createdAt: z.iso.datetime(),
  purchasingDraftId: planningId.nullable(),
});
const cut = z.string().regex(/^[a-f0-9]{64}$/u);
export const createPlanningProposal = z.strictObject({
  requestId: planningId,
  previewToken: cut,
});
export const planningView = z.object({
  articleId: planningId,
  warehouseId: planningId,
  unitCode: z.string(),
  policy: planningPolicy.nullable(),
  free: z.int().nonnegative(),
  inbound: planningInbound.nullable(),
  sales: planningSales.nullable(),
  coverageDays: z.number().nonnegative().nullable(),
  coverageState: z.enum(["unconfigured", "unavailable", "no_sales", "known"]),
  projected: z.number().nullable(),
  threshold: z.enum([
    "below_minimum",
    "at_or_below_reorder",
    "above_reorder",
    "unconfigured",
    "unknown",
  ]),
  belowSafety: z.boolean().nullable(),
  suggested: positive.nullable(),
  exceedsMaximum: z.boolean(),
  proposal: planningProposal.nullable(),
  purchaseCost: z.null(),
  previewToken: cut.nullable(),
});
export type PlanningView = z.infer<typeof planningView>;
export type PlanningProposal = z.infer<typeof planningProposal>;
export type PlanningPolicyInput = z.infer<typeof planningPolicyInput>;
export type CreatePlanningProposal = z.infer<typeof createPlanningProposal>;
