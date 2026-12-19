import { z } from "zod";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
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
