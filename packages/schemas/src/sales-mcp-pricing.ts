import { z } from "zod";
import { priceChangeFingerprint, priceChangeReason } from "./price-changes.ts";
import {
  salesPositiveDecimal,
  salesPriceListCandidate,
  salesPriceRuleCandidate,
  salesPriceRuleInput,
} from "./sales-pricing.ts";

const uuid = z.uuid().toLowerCase();
const before = z.strictObject({
  id: uuid,
  version: z.int().positive(),
  value: z.string(),
});
const approvalFields = {
  schemaVersion: z.literal(1),
  fingerprint: priceChangeFingerprint,
  reason: priceChangeReason,
  before: before.nullable(),
};

export const salesMcpPricingApproval = z.discriminatedUnion("kind", [
  z.strictObject({
    ...approvalFields,
    kind: z.literal("fixed_price"),
    rule: salesPriceRuleCandidate.extend({
      expectedVersion: salesPriceRuleInput.shape.expectedVersion,
      scope: z.literal("list"),
      articleId: uuid,
      listId: uuid,
      customerId: z.null(),
      groupId: z.null(),
      variantGroupId: z.never().optional(),
      archived: z.literal(false),
      unitCode: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
      value: z.strictObject({
        kind: z.literal("price"),
        net: salesPositiveDecimal,
        campaign: z.literal(false),
        combinable: z.literal(false),
        convert: z.literal(false),
      }),
    }),
  }),
  z.strictObject({
    ...approvalFields,
    kind: z.literal("price_list"),
    before,
    list: salesPriceListCandidate.extend({
      expectedVersion: z.int().positive(),
      archived: z.literal(false),
    }),
  }),
]);

export const salesMcpPricingReceipt = z.strictObject({
  kind: z.enum(["fixed_price", "price_list"]),
  id: uuid,
  version: z.int().positive(),
});
