import { z } from "zod";
import {
  salesCurrencies,
  salesLineDiscount,
  salesLineQuantity,
} from "./sales-line.ts";
import {
  salesLineTaxEvidence,
  salesTaxPreviewInput,
  salesTaxPreviewView,
} from "./sales-tax.ts";

const money = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/u);

export const salesFreightPrice = z.strictObject({
  amount: money,
  currency: salesCurrencies,
  basis: z.enum(["net", "gross"]),
});

export const salesFreightTaxGroup = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/u),
  goodsNet: money,
  net: money,
  tax: money,
  gross: money,
  basisPoints: z.int().min(0).max(10_000),
  sources: z
    .array(z.strictObject({ lineId: z.uuid(), tax: salesLineTaxEvidence }))
    .min(1)
    .max(100),
});

export const salesFreightTax = z.strictObject({
  price: salesFreightPrice,
  status: z.enum(["resolved", "review"]),
  reason: z
    .enum([
      "TAX_EVIDENCE_REQUIRED",
      "GOODS_VALUE_REQUIRED",
      "GROSS_NOT_REPRESENTABLE",
    ])
    .nullable(),
  groups: z.array(salesFreightTaxGroup),
});

export const salesTaxAndFreightPreviewInput = salesTaxPreviewInput.extend({
  freight: salesFreightPrice
    .extend({
      goods: z
        .array(
          z.strictObject({
            lineId: z.uuid(),
            unitNet: money,
            quantity: salesLineQuantity,
            discountBasisPoints: salesLineDiscount.optional(),
          }),
        )
        .min(1)
        .max(100)
        .refine(
          (goods) =>
            new Set(goods.map(({ lineId }) => lineId)).size === goods.length,
        ),
    })
    .optional(),
});

export const salesTaxAndFreightPreviewView = salesTaxPreviewView.extend({
  freight: salesFreightTax.optional(),
});

export type SalesFreightPrice = z.infer<typeof salesFreightPrice>;
export type SalesFreightTaxGroup = z.infer<typeof salesFreightTaxGroup>;
export type SalesFreightTax = z.infer<typeof salesFreightTax>;
