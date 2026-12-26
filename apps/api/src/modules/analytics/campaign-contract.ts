import { z } from "zod";
import {
  campaignCatalogEntrySchema,
  campaignCodeSchema,
  campaignLandingSchema,
  campaignObservationSchema,
} from "../../../../../packages/module-contracts/src/analytics-campaigns.ts";

const costBinding = z.strictObject({
  source: campaignCodeSchema,
  accountId: campaignCodeSchema,
  externalCampaignId: campaignCodeSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  timezone: z
    .string()
    .max(100)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }),
});

export const campaignCreateInput = campaignObservationSchema
  .omit({ id: true })
  .extend({
    label: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[^\p{C}]+$/u),
    destination: z.string().max(2048),
    source: campaignCodeSchema,
    medium: campaignCodeSchema,
    name: campaignCodeSchema,
    legacyAliases: campaignCatalogEntrySchema.shape.legacyAliases
      .unwrap()
      .default([]),
    costBinding: costBinding.optional(),
  });

export const savedCampaign = campaignCreateInput.extend({
  id: campaignObservationSchema.shape.id,
  destination: campaignLandingSchema,
});
export const savedCampaigns = z.array(savedCampaign).max(100);

export const campaignLinkInput = z.strictObject({
  destination: z.string().max(2048).optional(),
  replaceExisting: z.boolean().default(false),
});
