import { z } from "zod";
import { salesProcessKind } from "./sales-process-profiles.ts";

const uuid = z.uuid().toLowerCase();
const documentVersion = z.int().positive().max(2_147_483_647);
const ruleVersion = z.int().min(0).max(2_147_483_647);
const basisPoints = z.int().min(0).max(10_000);
const source = { id: uuid, version: documentVersion };

export const salesDiscountSource = z.discriminatedUnion("kind", [
  z.strictObject({
    ...source,
    kind: z.literal("draft_release"),
    destinationKind: z.enum(["delivery", "pickup", "service"]).optional(),
  }),
  z.strictObject({
    ...source,
    kind: z.literal("immediate_sale"),
    soldOn: z.iso.date(),
  }),
  z.strictObject({
    ...source,
    kind: z.literal("offer_order"),
    processProfileKind: salesProcessKind.optional(),
  }),
]);

export const salesDiscountRuleSettings = z.strictObject({
  version: ruleVersion,
  thresholdBasisPoints: basisPoints.nullable(),
  canManage: z.boolean(),
});

export const salesDiscountRuleInput = z.strictObject({
  expectedVersion: ruleVersion,
  thresholdBasisPoints: basisPoints.nullable(),
});

export const salesDiscountApprovalLine = z.strictObject({
  position: z.int().nonnegative(),
  lineId: uuid.optional(),
  description: z.string().min(1),
  discountBasisPoints: basisPoints,
});

export const salesDiscountApprovalView = z.strictObject({
  status: z.enum(["required", "pending", "approved", "rejected", "stale"]),
  selector: salesDiscountSource,
  thresholdBasisPoints: basisPoints,
  ruleVersion: z.int().positive(),
  lines: z.array(salesDiscountApprovalLine).min(1).max(100),
  canRequest: z.boolean(),
  request: z
    .strictObject({
      id: uuid,
      version: documentVersion,
      packageHash: z.string().regex(/^[0-9a-f]{64}$/u),
      expiresAt: z.iso.datetime(),
      canDecide: z.boolean(),
      reason: z.string().min(1).max(500).optional(),
    })
    .nullable(),
});

export const salesDiscountApprovalPreviewView = z.strictObject({
  approval: salesDiscountApprovalView.nullable(),
});

export type SalesDiscountSource = z.output<typeof salesDiscountSource>;
export type SalesDiscountApprovalLine = z.output<
  typeof salesDiscountApprovalLine
>;
export type SalesDiscountApproval = z.output<typeof salesDiscountApprovalView>;
export type SalesDiscountRuleSettings = z.output<
  typeof salesDiscountRuleSettings
>;
export type SalesDiscountRuleInput = z.output<typeof salesDiscountRuleInput>;
