import { salesLineTax, salesLineTaxEvidence, salesTaxContext } from "./sales-tax.ts";
import { z } from "zod";
import { compareSalesQuantities } from "../../module-contracts/src/sales-quantities.ts";
import { bomQuery } from "./inventory-bundles.ts";
import { contentLimits } from "./inventory-content.ts";
import { languageCode, MAX_CONTENT_LANGUAGES } from "./project-settings.ts";

export const salesCurrencies = z.enum(["EUR", "USD", "GBP", "CHF", "USDC"]);
const decimalQuantity = z
  .string()
  .regex(/^[0-9]{1,10}(?:\.[0-9]{1,6})?$/, { abort: true });
export const salesQuantityValue = z.union([
  z.int().nonnegative().max(9_999_999_999),
  decimalQuantity,
]);
export const salesLineQuantity = z.union([
  z.int().positive().max(1_000_000),
  decimalQuantity.refine(
    (quantity) =>
      compareSalesQuantities(quantity, 0) > 0 &&
      compareSalesQuantities(quantity, 1_000_000) <= 0,
    {
      message: "Quantity must be greater than zero and at most 1000000",
      abort: true,
    },
  ),
]);
export { salesLineTax };
export const salesLineDiscount = z.int().min(0).max(10_000);
export const salesLinePriceSource = z.literal("manual");
// A recorded legacy unit may use the Inventory domain-key length.
export const salesLineUnit = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\x00-\x1f\x7f]*$/u);

export const salesLineUnitCode = salesLineUnit;

const salesUnitFactor = z.strictObject({
  unitCode: salesLineUnitCode,
  baseUnitCode: salesLineUnitCode,
  numerator: z.string().regex(/^[1-9][0-9]{0,17}$/),
  denominator: z.string().regex(/^[1-9][0-9]{0,17}$/),
});

export const salesQuantitySnapshot = salesUnitFactor.extend({
  baseQuantity: z.int().positive().max(2_147_483_647).nullable(),
});

export const salesLineUnitSelection = z.strictObject({
  id: z.uuid().optional(),
  itemId: z.uuid().nullable().optional(),
  articleId: z.uuid().nullable().optional(),
  setLocation: bomQuery.shape.location,
  unit: salesLineUnit.optional(),
  unitCode: salesLineUnitCode.optional(),
});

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
  orderId: z.uuid().optional(),
  offerId: z.uuid().optional(),
  orderShipping: z.strictObject({
    methodId: z.uuid(),
    taxContext: salesTaxContext.nullable(),
  }).optional(),
  lines: z
    .array(salesLineMoneyInput.extend(salesLineUnitSelection.shape))
    .max(100),
});

const salesUnitChoices = {
  baseUnitCode: salesLineUnitCode.optional(),
  units: z.array(salesUnitFactor).optional(),
};
const salesCatalogArticle = z.object({
  id: z.uuid(),
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  ...salesUnitChoices,
});

export const salesLineCatalogView = z.object({
  availability: z.enum(["ready", "forbidden", "unavailable"]),
  items: z.array(
    z.object({
      id: z.uuid(),
      articleId: z.uuid(),
      sku: z.string(),
      variant: z.string(),
      unit: z.string(),
      ...salesUnitChoices,
      location: z.string(),
    }),
  ),
  stockArticles: z.array(salesCatalogArticle),
  nonstockArticles: z.array(salesCatalogArticle),
  setArticles: z.array(
    z.object({
      id: z.uuid(),
      sku: z.string(),
      name: z.string(),
      unit: z.string(),
      ...salesUnitChoices,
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

export const salesOrderShippingCharge = z.strictObject({
  unitNet: z.string(),
  taxBasisPoints: salesLineTax,
  taxEvidence: salesLineTaxEvidence.optional(),
});

export const salesLineTotalsView = z.strictObject({
  currency: salesCurrencies,
  lines: z
    .array(
      amounts.extend({
        effectiveUnitNet: z.string(),
        unitSnapshot: salesQuantitySnapshot.optional(),
      }),
    )
    .max(100),
  totals: amounts,
  shipping: amounts.omit({ discount: true }).extend({ taxBasisPoints: salesLineTax.optional() }).optional(),
});

export type SalesCurrency = z.infer<typeof salesCurrencies>;
export type SalesLineMoneyInput = z.infer<typeof salesLineMoneyInput>;
export type SalesLineTotalsInput = z.infer<typeof salesLineTotalsInput>;
export type SalesLineTotalsView = z.infer<typeof salesLineTotalsView>;
export type SalesLineCatalogView = z.infer<typeof salesLineCatalogView>;
export type SalesLineLocalizedTexts = z.infer<typeof salesLineLocalizedTexts>;

export type SalesOrderShippingCharge = z.infer<typeof salesOrderShippingCharge>;
