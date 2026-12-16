import { z } from "zod";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const day = z.iso.date().refine((value) => !value.startsWith("0000-"));
const currency = z.literal("EUR");
const amount = z
  .string()
  .trim()
  .regex(/^[0-9]{1,12}(?:\.[0-9]{1,2})?$/u);

export const workMilestoneBillingProjectParams = z.strictObject({
  projectId: uuid,
  id: uuid,
});

export const workMilestoneBillingApproveInput = z.strictObject({
  expectedVersion: z.int().nonnegative().max(2_147_483_647),
  milestoneVersion: version,
  orderId: uuid,
  netAmount: amount,
  currency,
  serviceFrom: day,
  serviceTo: day,
  confirmed: z.literal(true),
});

export const workMilestoneBillingRevokeInput = z.strictObject({
  expectedVersion: version,
  reason: z.string().trim().min(1).max(500),
  confirmed: z.literal(true),
});

export const workMilestoneBillingAcceptance = z.strictObject({
  id: uuid,
  version,
  milestoneId: uuid,
  milestoneVersion: version,
  title: z.string().min(1).max(200),
  orderId: uuid,
  netAmount: amount,
  currency,
  serviceFrom: day,
  serviceTo: day,
  status: z.enum(["approved", "revoked"]),
  approvedBy: z.string().min(1),
  approvedAt: z.iso.datetime(),
  revokeReason: z.string().min(1).max(500).optional(),
});

export const workMilestoneBillingView = z.strictObject({
  active: z.boolean(),
  canManage: z.boolean(),
  state: z.enum(["missing", "approved", "revoked", "stale"]),
  acceptance: workMilestoneBillingAcceptance.nullable(),
});

export const salesMilestoneBillingItem = z.strictObject({
  acceptance: workMilestoneBillingAcceptance,
  status: z.enum(["available", "linked", "invoiced", "unavailable"]),
  serviceProofId: uuid.optional(),
});
export const salesMilestoneBillingOrderView = z.strictObject({
  active: z.boolean(),
  items: z.array(salesMilestoneBillingItem),
});
export const salesMilestoneBillingDraftView = z.strictObject({
  active: z.boolean(),
  item: salesMilestoneBillingItem.nullable(),
});
export const salesMilestoneBillingLinkInput = z.strictObject({
  milestoneId: uuid,
  acceptanceVersion: version,
  confirmed: z.literal(true),
});

export type WorkMilestoneBillingAcceptance = z.output<
  typeof workMilestoneBillingAcceptance
>;
export type WorkMilestoneBillingView = z.output<
  typeof workMilestoneBillingView
>;
export type WorkMilestoneBillingApproveInput = z.output<
  typeof workMilestoneBillingApproveInput
>;
export type WorkMilestoneBillingRevokeInput = z.output<
  typeof workMilestoneBillingRevokeInput
>;
export type SalesMilestoneBillingItem = z.output<
  typeof salesMilestoneBillingItem
>;
export type SalesMilestoneBillingOrderView = z.output<
  typeof salesMilestoneBillingOrderView
>;
export type SalesMilestoneBillingDraftView = z.output<
  typeof salesMilestoneBillingDraftView
>;
export type SalesMilestoneBillingLinkInput = z.output<
  typeof salesMilestoneBillingLinkInput
>;
