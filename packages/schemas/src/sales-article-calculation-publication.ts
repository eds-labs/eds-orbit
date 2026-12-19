import { z } from "zod";
import { articleCalculationInput } from "./sales-article-calculation.ts";
import { calculationReason } from "./sales-article-prices.ts";
import { salesPriceRuleInput } from "./sales-pricing.ts";

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const articleCalculationPublicationDraft = z.strictObject({
  calculation: articleCalculationInput,
  rule: salesPriceRuleInput,
  calculationFingerprint: fingerprint.optional(),
});

export const articleCalculationPublicationInput =
  articleCalculationPublicationDraft.extend({
    fingerprint,
    reason: calculationReason,
    acceptWarning: z.literal(true).optional(),
  });

const reviewStatus = z.enum(["ready", "warning", "blocked"]);
export const articleCalculationPublicationReview = z.strictObject({
  fingerprint,
  outcome: reviewStatus,
  terms: z
    .array(
      z.strictObject({
        kind: z.enum(["base", "breakpoint"]),
        quantity: z.string(),
        net: z.string(),
        status: reviewStatus,
        reason: z.string().optional(),
      }),
    )
    .max(41),
});

export type ArticleCalculationPublicationDraft = z.output<
  typeof articleCalculationPublicationDraft
>;
export type ArticleCalculationPublicationInput = z.output<
  typeof articleCalculationPublicationInput
>;
export type ArticleCalculationPublicationReview = z.output<
  typeof articleCalculationPublicationReview
>;
