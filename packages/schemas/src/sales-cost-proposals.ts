import { z } from "zod";
import {
  articleCalculationCost,
  articleCalculationInput,
  articleCalculationView,
} from "./sales-article-calculation.ts";
import { calculationReason } from "./sales-article-prices.ts";
import { salesPriceCurrency, salesPriceDay } from "./sales-pricing.ts";

const uuid = z.uuid().toLowerCase();
const unit = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);
const version = z.int().positive().max(2_147_483_647);
const amount = z.string().regex(/^\d+(?:\.\d{1,6})?$/);
export const salesCostWatchSettings = z.strictObject({
  quantity: articleCalculationInput.shape.quantity,
  costBasis: articleCalculationInput.shape.costBasis,
  strategy: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("targetMargin"),
      basisPoints: z.int().min(0).max(9_999),
    }),
    z.strictObject({
      kind: z.literal("markup"),
      basisPoints: z.int().min(0).max(100_000),
    }),
  ]),
  rounding: z.enum(["none", "90", "99"]),
  additionalSetCostNet: articleCalculationInput.shape.additionalSetCostNet,
});
const target = z.strictObject({
  articleId: uuid,
  listId: uuid,
  currency: salesPriceCurrency,
  unit,
});
export const salesCostWatchInput = target.extend({
  settings: salesCostWatchSettings,
  enabled: z.boolean(),
  expectedVersion: version.nullable(),
  requestId: uuid,
  reason: calculationReason,
});
export const salesCostWatchView = target.extend({
  id: uuid,
  articleLabel: z.string().optional(),
  listCode: z.string().optional(),
  version,
  settings: salesCostWatchSettings,
  enabled: z.boolean(),
  reason: calculationReason,
  configuredBy: z.string(),
  configuredAt: z.iso.datetime(),
  lastCheckedAt: z.iso.datetime().nullable(),
  lastIssue: z.string().nullable(),
  nextCheckAt: z.iso.datetime().nullable(),
});
export const salesCostProposalEvidence = target.extend({
  on: salesPriceDay,
  settings: salesCostWatchSettings,
  previousCost: articleCalculationCost,
  cost: articleCalculationCost,
  previousNet: amount.nullable(),
  deltaNet: z
    .string()
    .regex(/^-?\d+(?:\.\d{1,6})?$/)
    .nullable(),
  source: z.enum(["own", "inherited", "derived", "missing"]),
  sourceRuleId: uuid.nullable(),
  sourceRuleVersion: version.nullable(),
  sourceQuoteFingerprint: z.string().nullable(),
  calculationFingerprint: z.string(),
  set: articleCalculationView.shape.set,
  proposal: articleCalculationView.shape.proposal,
  marginPolicy: articleCalculationView.shape.marginPolicy,
});
export const salesCostProposalView = salesCostProposalEvidence.extend({
  id: uuid,
  watchId: uuid,
  watchVersion: version,
  recordedAt: z.iso.datetime(),
});
export const salesCostWatchQuery = z.strictObject({
  articleId: uuid.optional(),
  page: z.coerce.number().int().min(1).max(1_000).default(1),
});
export const salesCostProposalQuery = salesCostWatchQuery
  .omit({ articleId: true })
  .extend({
    watchId: uuid,
  });
export const salesCostWatchPage = z.strictObject({
  items: z.array(salesCostWatchView),
  hasNextPage: z.boolean(),
});
export const salesCostProposalPage = z.strictObject({
  items: z.array(salesCostProposalView),
  hasNextPage: z.boolean(),
});
export const salesCostWatchCheck = z.strictObject({
  watch: salesCostWatchView,
  proposal: salesCostProposalView.nullable(),
});
export type SalesCostWatchInput = z.output<typeof salesCostWatchInput>;
export type SalesCostWatchView = z.output<typeof salesCostWatchView>;
export type SalesCostProposalView = z.output<typeof salesCostProposalView>;
export type SalesCostProposalEvidence = z.output<
  typeof salesCostProposalEvidence
>;
