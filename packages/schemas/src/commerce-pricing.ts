import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import { salesPositiveDecimal, salesPriceCurrency, salesPriceDay } from "./sales-pricing.ts";

const id = z.uuid().toLowerCase();
const revision = z.int().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const country = z.string().length(2).refine(isErpCountryCode);
export const commercePriceAudience = z.enum(["B2C", "B2B"]);
export const commercePriceProfileInput = z.strictObject({
  expectedRevision: revision.nullable(),
  audience: commercePriceAudience,
  currency: salesPriceCurrency,
  listId: id.nullable(),
  allowStandardPrice: z.boolean(),
  destinationCountry: country.nullable(),
  requireGross: z.boolean(),
  enabled: z.boolean(),
}).refine((value) => !value.enabled || Boolean(value.listId || value.allowStandardPrice))
  .refine((value) => !value.requireGross || Boolean(value.destinationCountry));
export const commercePriceSelection = z.strictObject({
  audience: commercePriceAudience.optional(),
  currency: salesPriceCurrency.optional(),
  listId: id.optional(),
  quantity: salesPositiveDecimal.default("1"),
  unit: z.string().trim().min(1).max(40).optional(),
});
export const commercePriceApproval = z.strictObject({
  profileId: id,
  expectedProfileRevision: revision,
  expectedReleaseVersion: revision.nullable(),
  digest,
});
export const commercePriceBatchApproval = z.strictObject({
  items: z.array(commercePriceApproval.extend({ listingId: id })).min(1).max(25),
});
export const commercePriceProblem = z.enum(["unresolved", "conflict", "not_available", "approval_required"]);
export const commercePriceValidity = z.strictObject({ validFrom: salesPriceDay, validUntil: salesPriceDay.nullable() });
const amount = z.string().max(40).regex(/^\d+(?:\.\d{1,6})?$/u);
export const commerceReleasedPrice = z.strictObject({
  listingId: id, articleId: id, profileId: id, audience: commercePriceAudience,
  currency: salesPriceCurrency, releaseId: id, version: revision, priceRevision: digest,
  quantity: salesPositiveDecimal, unit: z.string(),
  unitNet: amount, unitGross: amount.nullable(), grossStatus: z.enum(["resolved", "checkout_required"]),
  taxCountry: country.nullable(), taxBasisPoints: z.int().nonnegative().nullable(),
  validity: commercePriceValidity, nextChangeOn: salesPriceDay.nullable(),
});
export const commerceExternalPriceReport = z.strictObject({
  eventRef: z.string().trim().min(1).max(160), sequence: revision,
  sourceRevision: z.string().trim().min(1).max(160), expectedPriceRevision: digest,
  profileId: id, observedAt: z.iso.datetime({ offset: true }),
  currency: salesPriceCurrency, unit: z.string().trim().min(1).max(40), quantity: salesPositiveDecimal,
  basis: z.enum(["net", "gross"]), amount,
});
export const commercePriceStream = z.literal("price");
export const commercePriceProjection = z.strictObject({
  kind: z.literal("price"), resourceId: id, listingId: id, profileId: id,
  priceRevision: digest,
});
export type CommercePriceProfileInput = z.output<typeof commercePriceProfileInput>;
export type CommercePriceSelection = z.output<typeof commercePriceSelection>;
export type CommerceReleasedPrice = z.output<typeof commerceReleasedPrice>;
