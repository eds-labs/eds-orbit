import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
  salesPriceListRevision,
  salesPriceRulePage,
  salesPriceRuleRevision,
} from "./sales-pricing.ts";

const uuid = z.uuid().toLowerCase();
export const articlePriceListInput = z.strictObject({
  currency: salesPriceCurrency,
  on: salesPriceDay,
  quantity: salesPositiveDecimal,
  unit: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/)
    .optional(),
  channelId: uuid.optional(),
  manualTaxBasisPoints: z.int().min(0).max(10_000).optional(),
  page: z.int().min(1).max(1_000).default(1),
  pageSize: z.int().min(1).max(20).default(10),
});
const taxBasisPoints = z.int().min(0).max(10_000);
const taxCountryCode = z.string().regex(/^[A-Z]{2}$/).refine(isErpCountryCode);
const articlePriceTaxMode = z.enum(["automatic", "manual"]);
const articlePriceTaxFields = {
  taxMode: articlePriceTaxMode.optional(),
  taxCountryCode: taxCountryCode.optional(),
  taxOn: salesPriceDay.optional(),
};
export const articlePriceTaxPreview = z.strictObject({
  mode: articlePriceTaxMode,
  countryCode: taxCountryCode.nullable(),
  defaultCountryCode: taxCountryCode.nullable(),
  on: salesPriceDay,
  status: z.enum(["resolved", "manual", "manual_required", "missing_country", "missing_class", "missing_rate", "ambiguous"]),
});
export type ArticlePriceTaxPreview = z.output<typeof articlePriceTaxPreview>;

export const articlePricingOverviewQuery = z.strictObject({
  ...articlePriceTaxFields,
  currency: salesPriceCurrency.optional(),
  page: z.coerce.number().int().min(1).max(1_000).default(1),
  manualTaxBasisPoints: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(taxBasisPoints).optional(),
});
export const articleStandardListSetup = z.strictObject({
  currency: salesPriceCurrency,
  confirmed: z.literal(true),
  mode: z.literal("reactivate").optional(),
});
export const articleStandardListSetupResult = z.strictObject({
  list: salesPriceListRevision,
  created: z.boolean(),
});
export const articlePricingAmountInput = z.strictObject({
  ...articlePriceTaxFields,
  currency: salesPriceCurrency,
  basis: z.enum(["net", "gross"]),
  amount: salesPositiveDecimal,
  manualTaxBasisPoints: taxBasisPoints.optional(),
});
export const articlePricingAmount = z.strictObject({
  net: z.string(),
  gross: z.string().nullable(),
  taxBasisPoints: taxBasisPoints.nullable(),
});
export const articlePriceSource = z.enum(["individual", "inherited", "calculated", "unavailable"]);
export const articleStandardListStatus = z.enum(["active", "missing", "inactive", "scheduled"]);

export const articlePriceHistoryQuery = z.strictObject({
  currency: salesPriceCurrency.optional(),
  listId: uuid.optional(),
  scope: z.enum(["rules", "conditions"]).default("rules"),
  on: salesPriceDay.optional(),
  page: z.coerce.number().int().min(1).max(1_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export const articlePriceHistoryPage = salesPriceRulePage.extend({
  items: z.array(
    salesPriceRuleRevision.extend({
      historyStatus: z.enum(["current", "future", "historical", "archived"]),
      listCode: z.string().nullable(),
    }),
  ),
});

export const articlePricingCapabilities = z.strictObject({
  sales: z.boolean(),
  conditions: z.boolean(),
  conditionPrepare: z.boolean(),
  prepare: z.boolean(),
  approve: z.boolean(),
  calculation: z.boolean(),
});

export const marginCostBasis = z.enum([
  "preferred",
  "cheapest",
  "lastActual",
  "weightedAverage",
  "manual",
]);
const marginMode = z.enum(["off", "warn", "block"]);
const version = z.int().positive().max(2_147_483_647);
export const calculationReason = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((value) => !/\p{Cc}/u.test(value));
export const articleMarginFields = z.strictObject({
  currency: salesPriceCurrency,
  mode: marginMode,
  minimumMarginBasisPoints: z.int().min(0).max(9_999),
  costBasis: marginCostBasis,
  reason: calculationReason,
});
export const articleMarginInput = articleMarginFields.extend({
  expectedVersion: version.nullable(),
  requestId: uuid,
});
export const articleMarginRevision = articleMarginFields.extend({
  version,
  recordedBy: z.string(),
  recordedAt: z.iso.datetime(),
});
export const articleMarginView = z.strictObject({
  policy: articleMarginRevision.nullable(),
  canManage: z.boolean(),
});
export const articleMarginProjection = articleMarginRevision
  .pick({
    version: true,
    mode: true,
    minimumMarginBasisPoints: true,
    costBasis: true,
  })
  .extend({
    outcome: z.enum(["pass", "warning", "blocked", "unavailable", "off"]),
  });
