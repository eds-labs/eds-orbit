import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredCommerceSalesChannels, type CommerceChannelActor } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";

/** An explicit channel never falls back to neutral pricing without Commerce authorization. */
export async function assertSalesPriceChannels(
  tx: DbTx,
  scope: Scope,
  channelIds: readonly string[],
  actor?: CommerceChannelActor,
) {
  if (!channelIds.length) return;
  const authority = registeredCommerceSalesChannels();
  const available = authority && await authority(tx, scope, channelIds, actor);
  if (!available || channelIds.some((channelId) => !available.has(channelId)))
    throw new DomainError("SALES_PRICE_CHANNEL_UNAVAILABLE", 404);
}
