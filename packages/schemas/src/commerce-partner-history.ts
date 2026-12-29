import { z } from "zod";
import { commerceChannelKind, commerceState } from "./commerce.ts";

const id = z.uuid().toLowerCase();
const memberAccount = z.object({
  id,
  name: z.string().max(120),
  platformType: z.string().max(60),
  status: commerceState,
});

export const commercePartnerCustomerQuery = z.strictObject({
  kind: z.enum(["identities", "channels"]),
  after: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const commercePartnerIdentityPage = z.object({
  items: z
    .array(
      z.object({
        id,
        externalCustomerId: z.string().max(160),
        account: memberAccount,
      }),
    )
    .max(100),
  next: id.nullable(),
});

export const commercePartnerChannelPage = z.object({
  items: z
    .array(
      z.object({
        id,
        name: z.string().max(120),
        kind: commerceChannelKind,
        status: commerceState,
        account: memberAccount,
      }),
    )
    .max(100),
  next: id.nullable(),
});

export const commercePartnerOrderSourceView = z.object({
  origin: commerceChannelKind,
  externalOrderNumber: z.string().max(160).nullable(),
  channelId: id,
  channelName: z.string().max(120),
});

export type CommercePartnerIdentityPage = z.output<
  typeof commercePartnerIdentityPage
>;
export type CommercePartnerChannelPage = z.output<
  typeof commercePartnerChannelPage
>;
