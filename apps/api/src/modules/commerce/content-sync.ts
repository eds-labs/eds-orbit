import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { z } from "zod";
import { commerceExternalId, commercePage, commerceReconciliationRequest, commerceCheckpoint } from "../../../../../packages/schemas/src/commerce.ts";
import { attributeMapping, categoryMapping, channelContentStream, contentId, effectiveChannelContent } from "../../../../../packages/schemas/src/commerce-content.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { hash } from "../../platform/shared.ts";
import { channelCatalog } from "./catalog.ts";
import { keyOf, refreshProjection } from "./catalog-sync.ts";
import { type AuthorizedCommerceChannel } from "./contract.ts";
import { liveMedia } from "./content-approval.ts";
import { channelWhere } from "./channel-content.ts";
import { activeTaxonomy, mappingValidity } from "./taxonomy.ts";

async function currentApprovals(tx: DbTx, scope: ReturnType<typeof channelWhere>, ids: string[]) {
  if (!ids.length) return [];
  return tx.$queryRaw<{
    listingId: string; version: number; digest: string; payload: Prisma.JsonValue;
  }[]>`
    SELECT a."listingId", a.version, a.digest, a.payload
    FROM "CommerceContentApproval" a
    JOIN "CommerceListing" l ON l."workspaceId" = a."workspaceId" AND l."projectId" = a."projectId"
      AND l."channelId" = a."channelId" AND l.id = a."listingId" AND l."contentVersion" = a.version
    WHERE a."workspaceId" = ${scope.workspaceId}::uuid AND a."projectId" = ${scope.projectId}::uuid
      AND a."channelId" = ${scope.channelId}::uuid
      AND a."listingId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY a."listingId"
  `;
}

const feedKinds = ["content", "taxonomy", "category", "attribute", "category-mapping", "attribute-mapping"] as const;
export const contentFeedIdentity = z.object({
  kind: z.enum(feedKinds), resourceId: contentId, externalId: commerceExternalId.optional(),
});
export const contentFeedItem = contentFeedIdentity.extend({ articleId: contentId.nullable(), revision: z.string() });
export const contentFeedPage = commercePage(contentFeedItem);
export const contentFeedDelta = z.object({
  items: z.array(contentFeedIdentity.extend({
    eventId: contentId, revision: z.int().positive(), operation: z.enum(["upsert", "tombstone"]), payload: contentFeedItem.optional(),
  })),
  highWatermark: contentId, nextCursor: contentId.nullable(),
});
export const contentCheckpoint = commerceCheckpoint.extend({ stream: channelContentStream });
export const contentReconciliation = commerceReconciliationRequest.extend({ stream: channelContentStream });

function taxonomyResourceId(channelId: string, kind: string, externalId: string) {
  const digest = hash([channelId, kind, externalId]);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export async function refreshContentFeed(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel) {
  const scope = principal.scope;
  const channel = { ...access.channel, account: { ...access.channel.account, installation: access.installation } };
  const where = channelWhere(scope, channel.id);
  const items = new Map<string, z.infer<typeof contentFeedItem>>();
  const catalog = await channelCatalog(tx, scope, channel, "authorized-connector");
  if (channel.status === "active" && channel.account.status === "active") {
    const [active, mappings, approvals] = await Promise.all([
      activeTaxonomy(tx, scope, channel.id),
      tx.commerceTaxonomyMapping.findMany({ where, orderBy: [{ kind: "asc" }, { nativeId: "asc" }] }),
      currentApprovals(tx, where, catalog.listings.filter((row) => row.contentVersion !== null && row.desiredState === "published").map(({ id }) => id)),
    ]);
    if (active.revision || mappings.length) {
      const taxonomy = { kind: "taxonomy" as const, resourceId: channel.id, articleId: null,
        revision: hash([active.revision, mappings.map(({ kind, nativeId, revision, data }) => [
          kind, nativeId, revision, mappingValidity(kind === "category" ? "category" : "attribute", data, active.taxonomy),
        ])]) };
      items.set(keyOf(taxonomy), taxonomy);
    }
    for (const [kind, definitions] of [["category", active.taxonomy.categories], ["attribute", active.taxonomy.attributes]] as const) {
      for (const definition of definitions) {
        const row = { kind, resourceId: taxonomyResourceId(channel.id, kind, definition.id),
          externalId: definition.id, articleId: null, revision: hash(definition) };
        items.set(keyOf(row), row);
      }
    }
    for (const { kind, nativeId, revision, data } of mappings) {
      const field = kind === "category" ? "category" : "attribute";
      const hasTargets = field === "category" ? categoryMapping.parse(data).ids.length : attributeMapping.parse(data).targets.length;
      if (!hasTargets) continue;
      const row = { kind: `${field}-mapping` as const, resourceId: nativeId, articleId: null,
        revision: hash([revision, mappingValidity(field, data, active.taxonomy)]) };
      items.set(keyOf(row), row);
    }
    const current = new Map(catalog.listings.map((row) => [row.id, row]));
    for (const approval of approvals) {
      const listing = current.get(approval.listingId);
      if (listing?.contentVersion !== approval.version || listing.contentDigest !== approval.digest) continue;
      const payload = z.array(effectiveChannelContent).parse(approval.payload);
      const media = [...new Map(payload.flatMap((row) => row.media).map((row) => [row.releaseId, row])).values()];
      const accessible = await liveMedia(tx, scope, channel.id, listing.articleId, media);
      const row = { kind: "content" as const, resourceId: listing.id, articleId: listing.articleId,
        revision: hash([approval.digest, accessible.map(({ releaseId }) => releaseId)]) };
      items.set(keyOf(row), row);
    }
  }
  return refreshProjection(tx, access, channelContentStream.value, [...feedKinds], items, contentFeedIdentity);
}
