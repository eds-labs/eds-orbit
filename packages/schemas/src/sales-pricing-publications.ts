import { z } from "zod";
import { salesPricingDraftKind } from "./sales-pricing-drafts.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);

const change = z.strictObject({
  draftId: uuid,
  expectedDraftVersion: version,
  active: z.boolean(),
});

export const salesPricingPublicationPreviewInput = z.strictObject({
  expectedVersion: version.nullable(),
  entries: z
    .array(change)
    .min(1)
    .max(50)
    .refine(
      (entries) =>
        new Set(entries.map(({ draftId }) => draftId)).size === entries.length,
      "Each draft may be selected once",
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .refine((value) => !/\p{Cc}/u.test(value)),
});

export const salesPricingPublicationInput =
  salesPricingPublicationPreviewInput.extend({
    requestId: uuid,
    fingerprint,
  });

export const salesPricingPublicationPreview =
  salesPricingPublicationPreviewInput.extend({
    fingerprint,
  });

const pin = z.strictObject({
  draftId: uuid,
  draftVersion: version,
  kind: salesPricingDraftKind,
});

export const salesPricingPublicationState = z.strictObject({
  version: version.nullable(),
  entries: z.array(pin),
});

export const salesPricingPublicationReceipt = z.strictObject({
  version,
  publicationId: uuid,
  entries: z.array(pin.extend({ active: z.boolean() })),
  recordedAt: z.iso.datetime(),
});

export type SalesPricingPublicationPreviewInput = z.output<
  typeof salesPricingPublicationPreviewInput
>;
export type SalesPricingPublicationInput = z.output<
  typeof salesPricingPublicationInput
>;
export type SalesPricingPublicationReceipt = z.output<
  typeof salesPricingPublicationReceipt
>;
