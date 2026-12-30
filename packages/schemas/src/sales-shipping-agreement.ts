import { z } from "zod";
import {
  shippingProfileQuote,
  shippingQuoteContext,
} from "./logistics-shipping-profiles.ts";
import { salesCurrencies, salesLineTotalsView } from "./sales-line.ts";
import { salesFreightPrice, salesFreightTax } from "./sales-shipping-tax.ts";

export const shippingAgreementTerms = z.strictObject({
  packageCount: z.int().positive().max(500).nullable().optional(),
  manualPrice: salesFreightPrice
    .extend({
      reason: z.string().trim().min(1).max(500),
    })
    .nullable()
    .optional(),
});

export const salesShippingAgreement = z.strictObject({
  methodId: z.uuid(),
  methodVersion: z.int().positive(),
  external: z
    .strictObject({
      price: salesFreightPrice,
      reportedNet: salesFreightPrice.shape.amount,
      reportedTax: salesFreightPrice.shape.amount,
    })
    .optional(),
  profileId: z.uuid().nullable(),
  revisionId: z.uuid().nullable(),
  evaluatedAt: z.iso.datetime(),
  source: z.enum(["profile", "manual", "external"]),
  channelId: z.uuid().nullable(),
  packageCount: z.int().positive().max(500).nullable(),
  reason: z.string().nullable(),
  tax: salesFreightTax.nullable(),
  ruleRevisions: z.array(z.uuid()),
  calculation: z.strictObject({
    context: shippingQuoteContext,
    quote: shippingProfileQuote.nullable(),
  }),
});

export type SalesShippingAgreement = z.infer<typeof salesShippingAgreement>;
export type ShippingAgreementTerms = z.infer<typeof shippingAgreementTerms>;

export const salesFreightReview = z.strictObject({
  currency: salesCurrencies,
  amounts: salesLineTotalsView.shape.shipping.unwrap().nullable(),
  agreement: salesShippingAgreement.nullable(),
});
export type SalesFreightReview = z.output<typeof salesFreightReview>;
