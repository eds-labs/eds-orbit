import { z } from "zod";
import { salesPriceCurrency, salesPriceDay } from "./sales-pricing.ts";

const uuid = z.uuid().toLowerCase();
const kind = z.enum(["price", "retail", "floor"]);
const mode = z.enum(["inherit", "override", "exclude"]);
const version = z.int().positive().max(2_147_483_647);
const reason = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((value) => !/\p{Cc}/u.test(value));
const target = {
  listId: uuid.nullable(),
  kind,
  currency: salesPriceCurrency,
};

export const salesVariantPolicyInput = z
  .strictObject({
    ...target,
    expectedVersion: version.nullable(),
    requestId: uuid,
    mode: z.enum(["inherit", "override", "exclude", "reset"]),
    validFrom: salesPriceDay,
    reason,
  })
  .refine(({ kind, listId }) => (kind === "price") === Boolean(listId));

export const salesVariantPolicyRevision = z.strictObject({
  ...target,
  id: uuid,
  mode,
  validFrom: salesPriceDay,
  version,
  recordedAt: z.iso.datetime(),
  recordedBy: z.string().min(1),
  reason,
});

export const salesVariantPricingGroup = z.strictObject({
  id: uuid,
  code: z.string(),
  name: z.string(),
  baseUnitCode: z.string(),
  version,
  active: z.boolean(),
});

export const salesVariantPolicyQuery = z
  .strictObject({
    ...target,
    listId: uuid.optional(),
    on: salesPriceDay.optional(),
  })
  .refine(({ kind, listId }) => (kind === "price") === Boolean(listId));

export const salesVariantPolicyView = z.strictObject({
  group: salesVariantPricingGroup.nullable(),
  latest: salesVariantPolicyRevision.nullable(),
  effective: salesVariantPolicyRevision.nullable(),
  recent: z.array(salesVariantPolicyRevision).max(20),
});

export const salesVariantDecisionEvidence = z.strictObject({
  groupId: uuid,
  groupVersion: version,
  decisions: z
    .array(
      z.strictObject({
        id: uuid,
        version,
        listId: uuid.nullable(),
        kind,
        mode,
      }),
    )
    .max(16),
});

export type SalesVariantPricePolicyRevision = z.output<
  typeof salesVariantPolicyRevision
>;
export type SalesVariantPolicyInput = z.output<typeof salesVariantPolicyInput>;
export type SalesVariantDecisionEvidence = z.output<
  typeof salesVariantDecisionEvidence
>;
