import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { requireApiScope, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { CommerceResourceQuery } from "../../platform/modules/contributions.ts";
import { channelContentEnabled } from "./content-feature.ts";
import { authorizeApprovedMedia } from "./content-approval.ts";
import { requireCommerceChannel } from "./contract.ts";
import { commerceNotFound } from "./records.ts";
import { commerceScopes } from "./scopes.ts";

export async function commerceResourceAccess(tx: DbTx, principal: ApiPrincipal, resource: CommerceResourceQuery) {
  const { capability, channelId, articleId, listingId, resourceId } = resource;
  if (!channelContentEnabled() || capability !== "media.read" || !channelId || !articleId || !resourceId) throw commerceNotFound();
  for (const scope of [commerceScopes.channelRead, commerceScopes.catalogRead, commerceScopes.listingRead, "inventory:media.read"]) {
    requireApiScope(principal, scope);
  }
  const access = await requireCommerceChannel(tx, principal, channelId, "media.read");
  if (!(["channel.read", "catalog.read", "listing.read"].every((cap) => access.effective.includes(cap)))) throw commerceNotFound();
  return authorizeApprovedMedia(tx, principal.scope, channelId, articleId, resourceId, listingId);
}
