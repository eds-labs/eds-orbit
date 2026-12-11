import { z } from "zod";
import { contentLimits } from "./inventory-content.ts";
import { languageCode, MAX_CONTENT_LANGUAGES } from "./project-settings.ts";

export const salesCurrencies = z.enum(["EUR", "USD", "GBP", "CHF", "USDC"]);
export const salesLineQuantity = z.int().positive().max(1_000_000);
export const salesLineTax = z.int().min(0).max(10_000);
export const salesLineDiscount = z.int().min(0).max(10_000);
export const salesLinePriceSource = z.literal("manual");
export const salesLineUnit = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\x00-\x1f\x7f]*$/u);

export const salesLineArticleName = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\x00-\x1f\x7f]*$/u);
export const salesLineDescription = z
  .string()
  .max(contentLimits.salesDescription)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/u);
export const salesLineLocalizedTexts = z
  .record(
    languageCode,
    z.strictObject({
      articleName: salesLineArticleName.optional(),
      salesDescription: salesLineDescription.nullable().optional(),
    }),
  )
  .refine((texts) => Object.keys(texts).length <= MAX_CONTENT_LANGUAGES);

export const salesLineMoneyInput = z.strictObject({
  quantity: salesLineQuantity,
  unitNet: z.string().trim().min(1).max(80),
  discountBasisPoints: salesLineDiscount.optional(),
  taxBasisPoints: salesLineTax,
});

export const salesLineTotalsInput = z.strictObject({
  currency: salesCurrencies,
  lines: z.array(salesLineMoneyInput).max(100),
});

export const salesLineCatalogView = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      sku: z.string(),
      variant: z.string(),
      unit: z.string(),
      location: z.string(),
    }),
  ),
  nonstockArticles: z.array(
    z.object({
      id: z.uuid(),
      sku: z.string(),
      name: z.string(),
      unit: z.string(),
    }),
  ),
  setArticles: z.array(
    z.object({
      id: z.uuid(),
      sku: z.string(),
      name: z.string(),
      unit: z.string(),
      locations: z.array(z.string()),
    }),
  ),
});

const amounts = z.strictObject({
  net: z.string(),
  tax: z.string(),
  gross: z.string(),
  discount: z.string(),
});

export const salesLineTotalsView = z.strictObject({
  currency: salesCurrencies,
  lines: z.array(amounts.extend({ effectiveUnitNet: z.string() })).max(100),
  totals: amounts,
});

export type SalesCurrency = z.infer<typeof salesCurrencies>;
export type SalesLineMoneyInput = z.infer<typeof salesLineMoneyInput>;
export type SalesLineTotalsInput = z.infer<typeof salesLineTotalsInput>;
export type SalesLineTotalsView = z.infer<typeof salesLineTotalsView>;
export type SalesLineCatalogView = z.infer<typeof salesLineCatalogView>;
export type SalesLineLocalizedTexts = z.infer<typeof salesLineLocalizedTexts>;
