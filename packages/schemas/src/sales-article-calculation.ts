import { z } from "zod";
import { purchaseCostBasis } from "./purchasing-cost-basis.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
  salesPriceDecimal,
} from "./sales-pricing.ts";

const uuid = z.uuid().toLowerCase();
const unit = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);

export const articleCalculationCostBasis = z.enum([
  "preferred",
  "cheapest",
  "lastActual",
  "weightedAverage",
  "manual",
]);
export const articleCalculationInput = z.strictObject({
  currency: salesPriceCurrency,
  on: salesPriceDay.refine((value) => !value.startsWith("0000-")),
  quantity: salesPositiveDecimal,
  unit: unit.optional(),
  partnerId: uuid.optional(),
  channelId: uuid.optional(),
  manualTaxBasisPoints: z.int().min(0).max(10_000).optional(),
  costBasis: articleCalculationCostBasis,
  strategy: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("manual"), net: salesPriceDecimal }),
      z.strictObject({
        kind: z.literal("targetMargin"),
        basisPoints: z.int().min(0).max(9_999),
      }),
      z.strictObject({
        kind: z.literal("markup"),
        basisPoints: z.int().min(0).max(100_000),
      }),
      z.strictObject({ kind: z.literal("componentSales") }),
    ])
    .optional(),
  rounding: z.enum(["none", "90", "99"]).optional(),
  variableCostNet: salesPriceDecimal.optional(),
  additionalSetCostNet: salesPriceDecimal.optional(),
});

const available = z.strictObject({
  status: z.literal("available"),
  net: z.string(),
  basis: articleCalculationCostBasis,
  provenance: z
    .union([
      purchaseCostBasis.shape.preferred.unwrap().options[0].shape.provenance,
      purchaseCostBasis.shape.lastActual.options[0].shape.provenance,
      purchaseCostBasis.shape.weightedAverage.options[0].shape.provenance,
      purchaseCostBasis.shape.manual.options[0].shape.provenance,
    ])
    .optional(),
});
export const articleCalculationCost = z.discriminatedUnion("status", [
  available,
  z.strictObject({
    status: z.literal("unavailable"),
    basis: articleCalculationCostBasis,
    reason: z.string(),
  }),
]);

export const articleMarginPolicyPreview = z.strictObject({
  version: z.int().nonnegative(),
  costBasis: articleCalculationCostBasis,
  minimumMarginBasisPoints: z.int().min(0).max(9_999),
  mode: z.enum(["off", "warn", "block"]),
  outcome: z.enum(["pass", "warning", "blocked", "unavailable", "off"]),
});

export const articleCalculationView = z.strictObject({
  articleId: uuid,
  context: z.strictObject({
    currency: salesPriceCurrency,
    on: salesPriceDay.refine((value) => !value.startsWith("0000-")),
    quantity: salesPositiveDecimal,
    unit,
  }),
  quote: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("resolved"), fingerprint: z.string() }),
    z.strictObject({
      status: z.enum([
        "unresolved",
        "conflict",
        "not_available",
        "approval_required",
      ]),
      reason: z.string(),
    }),
  ]),
  sale: z.strictObject({
    net: z.string().nullable(),
    gross: z.string().nullable(),
    referenceNet: z.strictObject({ unit, net: z.string() }).nullable(),
    tax: z
      .strictObject({
        classId: uuid.nullable(),
        source: z.enum(["manual", "article_class"]),
        basisPoints: z.int().min(0).max(10_000),
      })
      .nullable(),
  }),
  cost: articleCalculationCost,
  metrics: z.strictObject({
    priceSource: z.enum(["current", "proposal"]),
    grossProfitNet: z.string().nullable(),
    marginPercent: z.string().nullable(),
    markupPercent: z.string().nullable(),
    contributionNet: z.string().nullable(),
  }),
  set: z
    .strictObject({
      versionId: uuid.nullable(),
      version: z.int().positive().nullable(),
      additionalNet: z.string(),
      componentSalesNet: z.string().nullable(),
      components: z
        .array(
          z.strictObject({
            articleId: uuid,
            sku: z.string(),
            name: z.string(),
            quantityPerSet: z.int().positive(),
            baseUnitCode: unit,
            cost: articleCalculationCost,
            lineCostNet: z.string().nullable(),
          }),
        )
        .max(100),
    })
    .nullable(),
  proposal: z
    .discriminatedUnion("status", [
      z.strictObject({
        status: z.enum(["ready", "blocked"]),
        unroundedNet: z.string(),
        net: z.string(),
        roundingDeltaNet: z.string(),
        reason: z.string().optional(),
      }),
      z.strictObject({ status: z.literal("unavailable"), reason: z.string() }),
    ])
    .nullable(),
  fingerprint: z.string(),
  marginPolicy: articleMarginPolicyPreview.optional(),
});

export type ArticleCalculationCostBasis = z.output<
  typeof articleCalculationCostBasis
>;
export type ArticleCalculationCost = z.output<typeof articleCalculationCost>;
export type ArticleCalculationInput = z.output<typeof articleCalculationInput>;
export type ArticleCalculationView = z.output<typeof articleCalculationView>;
