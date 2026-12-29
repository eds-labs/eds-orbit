import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { z } from "zod";
import { commerceExternalId, commercePage, commerceReconciliationRequest, commerceCheckpoint } from "../../../../../packages/schemas/src/commerce.ts";
import { attributeMapping, categoryMapping, channelContentStream, contentId, effectiveChannelContent } from "../../../../../packages/schemas/src/commerce-content.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { hash } from "../../platform/shared.ts";
import { keyOf, loadStoredProjection, projectionDelta, readSnapshotWindow, refreshCatalog, refreshProjection, storedProjectionSnapshot } from "./catalog-sync.ts";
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

async function projectTaxonomy(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel) {
  const scope = principal.scope;
  const channel = { ...access.channel, account: { ...access.channel.account, installation: access.installation } };
  const where = channelWhere(scope, channel.id);
  const items = new Map<string, z.infer<typeof contentFeedItem>>();
  if (channel.status === "active" && channel.account.status === "active") {
    const [active, mappings] = await Promise.all([
      activeTaxonomy(tx, scope, channel.id),
      tx.commerceTaxonomyMapping.findMany({ where, orderBy: [{ kind: "asc" }, { nativeId: "asc" }] }),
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
  }
  return refreshProjection(tx, access, channelContentStream.value, feedKinds.filter(kind => kind !== "content"), items, contentFeedIdentity);
}

const contentBatch = 200;
type ContentItem = z.infer<typeof contentFeedItem>;

async function projectContentListings(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, ids: string[]) {
  const scope = principal.scope;
  const where = channelWhere(scope, access.channel.id);
  const visible = await tx.commerceCatalogProjection.findMany({
    where: { ...where, kind: "listing", resourceId: { in: ids } }, select: { resourceId: true },
  });
  const listings = await tx.commerceListing.findMany({ where: {
    ...where, id: { in: visible.map(row => row.resourceId) }, contentVersion: { not: null }, desiredState: "published",
  }, select: { id: true, articleId: true, contentVersion: true, contentDigest: true } });
  const current = new Map(listings.map(row => [row.id, row]));
  const approvals = await currentApprovals(tx, where, listings.map(row => row.id));
  const items = new Map<string, ContentItem>();
  for (const approval of approvals) {
    const listing = current.get(approval.listingId);
    if (listing?.contentVersion !== approval.version || listing.contentDigest !== approval.digest) continue;
    const payload = z.array(effectiveChannelContent).parse(approval.payload);
    const media = [...new Map(payload.flatMap(row => row.media).map(row => [row.releaseId, row])).values()];
    const accessible = await liveMedia(tx, scope, access.channel.id, listing.articleId, media);
    const row = { kind: "content" as const, resourceId: listing.id, articleId: listing.articleId,
      revision: hash([approval.digest, accessible.map(({ releaseId }) => releaseId)]) };
    items.set(keyOf(row), row);
  }
  return refreshProjection(tx, access, channelContentStream.value, ["content"], items, contentFeedIdentity, { resourceId: { in: ids } });
}

async function allContentIdentities(tx: DbTx, access: AuthorizedCommerceChannel, after?: string) {
  const { workspaceId, projectId, id } = access.channel;
  const tenant = Prisma.sql`(${workspaceId}::uuid, ${projectId}::uuid, ${id}::uuid)`;
  return tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM (
      (SELECT id FROM "CommerceListing" WHERE ("workspaceId", "projectId", "channelId") = ${tenant}
        AND "contentVersion" IS NOT NULL AND "desiredState" = 'published'
        ${after ? Prisma.sql`AND id > ${after}::uuid` : Prisma.empty} ORDER BY id LIMIT ${contentBatch})
      UNION
      (SELECT "resourceId" AS id FROM "CommerceCatalogProjection" WHERE ("workspaceId", "projectId", "channelId") = ${tenant} AND kind = 'content'
        ${after ? Prisma.sql`AND "resourceId" > ${after}::uuid` : Prisma.empty} ORDER BY "resourceId" LIMIT ${contentBatch})
    ) AS identities ORDER BY id LIMIT ${contentBatch}
  `;
}

export async function refreshContentFeed(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel) {
  const scope = principal.scope;
  const where = channelWhere(scope, access.channel.id);
  const catalogHead = await refreshCatalog(tx, principal, access);
  const selectedStream = channelContentStream.value;
  const key = { workspaceId_projectId_channelId_stream: { ...where, stream: selectedStream } };
  const state = await tx.commerceSyncState.findUnique({ where: key });
  let head = state?.sourceRevision ?? 0;
  const context = hash([access.channel.status, access.channel.accessRevision, access.channel.account.revision, access.installation.revision]);
  const project = await tx.project.findFirstOrThrow({ where: { id: scope.projectId, workspaceId: scope.workspaceId }, select: { timezone: true } });
  const [{ day }] = await tx.$queryRaw<[{ day: string }]>`SELECT to_char((CURRENT_TIMESTAMP AT TIME ZONE ${project.timezone})::date, 'YYYY-MM-DD') AS day`;
  const contentDay = new Date(day);
  const prior = state?.contentCatalogRevision;
  const oldest = prior !== null && prior !== undefined && prior < catalogHead ? await tx.commerceChannelChange.findFirst({
    where: { ...where, stream: "article-listing" }, orderBy: { revision: "asc" }, select: { revision: true },
  }) : null;
  const rebuild = prior === null || prior === undefined || prior > catalogHead ||
    (prior < catalogHead && (!oldest || oldest.revision > prior + 1)) || state?.contentMediaDirty ||
    state?.contentContextHash !== context || state?.contentDay?.getTime() !== contentDay.getTime();
  if (rebuild) {
    let after: string | undefined;
    while (true) {
      const rows = await allContentIdentities(tx, access, after);
      if (!rows.length) break;
      head = (await projectContentListings(tx, principal, access, rows.map(row => row.id))).head;
      if (rows.length < contentBatch) break;
      after = rows.at(-1)!.id;
    }
  } else if (prior < catalogHead) {
    let position = prior;
    while (position < catalogHead) {
      const changes = await tx.commerceChannelChange.findMany({
        where: { ...where, stream: "article-listing", revision: { gt: position, lte: catalogHead } },
        orderBy: { revision: "asc" }, take: contentBatch, select: { payload: true, revision: true },
      });
      if (!changes.length) break;
      const ids = [...new Set(changes.flatMap(({ payload }) => {
        const result = listingChange.safeParse(payload);
        return result.success && result.data.kind === "listing" ? [result.data.resourceId] : [];
      }))];
      if (ids.length) head = (await projectContentListings(tx, principal, access, ids)).head;
      position = changes.at(-1)!.revision;
    }
  }
  if (!state || state.contentTaxonomyDirty || state.contentContextHash !== context) {
    head = (await projectTaxonomy(tx, principal, access)).head;
  }
  const update = { contentCatalogRevision: catalogHead, contentContextHash: context, contentDay, contentTaxonomyDirty: false, contentMediaDirty: false };
  await tx.commerceSyncState.upsert({ where: key, create: { ...where, stream: selectedStream, sourceRevision: head, ...update }, update });
  return head;
}

const listingChange = z.object({ kind: z.enum(["listing", "article"]), resourceId: contentId });

export function makeContentSnapshot(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, head: number, ref: string) {
  return storedProjectionSnapshot(tx, principal, access, head, ref, channelContentStream.value, feedKinds, contentFeedItem);
}

export async function readContentSnapshotPage(tx: DbTx, access: AuthorizedCommerceChannel, snapshotId: string, after: string | undefined, limit: number) {
  const window = await readSnapshotWindow(tx, access, snapshotId, channelContentStream.value, after, limit, contentFeedItem);
  const current = await loadStoredProjection(tx, access, window.items, contentFeedItem);
  return { items: window.items.flatMap(item => current.get(keyOf(item)) ?? []), nextCursor: window.nextCursor };
}

export function readContentDelta(tx: DbTx, access: AuthorizedCommerceChannel, head: number, cursor: string, limit: number) {
  return projectionDelta(tx, access, head, cursor, limit, channelContentStream.value, contentFeedItem, contentFeedIdentity,
    ids => loadStoredProjection(tx, access, ids, contentFeedItem));
}
