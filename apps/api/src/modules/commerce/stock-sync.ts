import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceStockAvailability } from "../../../../../packages/schemas/src/commerce-stock.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { DomainError } from "../../platform/shared.ts";
import { readChannelStockProjection } from "../inventory/contract.ts";
import { catalogSnapshot, keyOf } from "./catalog-sync.ts";
import { commerceSyncContext, commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { stockListingPolicy } from "./stock-rules.ts";
import { issueCursor, readCursor } from "./sync.ts";

export const stockStream = "stock";
const syncKey = (scope: Scope, channelId: string) => ({ ...commerceTenant(scope), channelId, stream: stockStream });
const stockIdentity = z.strictObject({ kind: z.literal("stock"), resourceId: z.uuid() });
export const stockFeedItem = stockIdentity.extend({ data: commerceStockAvailability });
export const stockFeedPage = z.strictObject({ items: z.array(stockFeedItem), nextCursor: z.string().nullable() });
export const stockFeedChanges = z.strictObject({
  items: z.array(stockIdentity.extend({
    eventId: z.uuid(), revision: z.int().positive(), operation: z.enum(["upsert", "tombstone"]),
    payload: stockFeedItem.optional(),
  })),
  highWatermark: z.uuid(), nextCursor: z.uuid().nullable(),
});

export async function touchStockListing(tx: DbTx, scope: Scope, channelId: string, listingId: string) {
  await tx.$executeRaw`SELECT commerce_touch_stock_listing(
    ${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${channelId}::uuid, ${listingId}::uuid
  )`;
}

export async function stockHead(tx: DbTx, principal: ApiPrincipal, channelId: string) {
  return (await tx.commerceSyncState.findUnique({
    where: { workspaceId_projectId_channelId_stream: syncKey(principal.scope, channelId) },
    select: { sourceRevision: true },
  }))?.sourceRevision ?? 0;
}

async function liveItem(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, resourceId: string) {
  try {
    const policy = await stockListingPolicy(tx, principal.scope, access.channel.id, resourceId, "authorized-connector");
    return { kind: "stock" as const, resourceId, data: await readChannelStockProjection(tx, principal.scope, access.channel.id, resourceId, policy) };
  } catch (error) {
    if (error instanceof DomainError && error.status === 404) return null;
    throw error;
  }
}

export async function makeStockSnapshot(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, requestRef: string) {
  const listed = await tx.$queryRaw<{ listingId: string }[]>`
    SELECT DISTINCT "listingId" FROM "InventoryChannelAllocation"
    WHERE ("workspaceId", "projectId", "channelId") = (${principal.workspaceId}::uuid, ${principal.projectId}::uuid, ${access.channel.id}::uuid)
    ORDER BY "listingId" LIMIT 2001
  `;
  if (listed.length > 2000) throw new DomainError("COMMERCE_STOCK_FEED_LIMIT", 409);
  const items = new Map(listed.map(({ listingId }) => {
    const row = { kind: "stock", resourceId: listingId };
    return [keyOf(row), row];
  }));
  return catalogSnapshot(tx, principal, access, { items, head: await stockHead(tx, principal, access.channel.id) }, requestRef, stockStream);
}

export async function readStockSnapshotPage(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, snapshotId: string, after: string | undefined, limit: number,
) {
  const snapshot = await tx.commerceSyncSnapshot.findFirst({ where: {
    ...syncKey(principal.scope, access.channel.id), id: snapshotId, contextHash: commerceSyncContext(access),
  } });
  if (!snapshot || snapshot.expiresAt <= new Date()) throw new DomainError("CURSOR_EXPIRED", 410);
  const identities = z.array(stockIdentity).parse(snapshot.payload);
  const index = after ? identities.findIndex(item => keyOf(item) === after) : -1;
  if (after && index < 0) throw new DomainError("CURSOR_INVALID", 400);
  const page = identities.slice(index + 1, index + 1 + limit);
  const items = (await Promise.all(page.map(item => liveItem(tx, principal, access, item.resourceId)))).filter(item => item !== null);
  const last = page.at(-1);
  return { items, nextCursor: last && index + 1 + limit < identities.length ? keyOf(last) : null };
}

export async function readStockChanges(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, cursorId: string, limit: number) {
  const head = await stockHead(tx, principal, access.channel.id);
  const cursor = await readCursor(tx, access, cursorId, stockStream, head);
  const rows = await tx.commerceChannelChange.findMany({ where: {
    ...syncKey(principal.scope, access.channel.id), revision: { gt: cursor.revision },
  }, orderBy: { revision: "asc" }, take: limit + 1 });
  const selected = rows.slice(0, limit);
  const items = await Promise.all(selected.map(async ({ id, revision, payload }) => {
    const identity = stockIdentity.parse(payload);
    const current = await liveItem(tx, principal, access, identity.resourceId);
    return { ...identity, eventId: id, revision, operation: current ? "upsert" : "tombstone", ...(current && { payload: current }) };
  }));
  const highWatermark = await issueCursor(tx, access, selected.at(-1)?.revision ?? cursor.revision, stockStream);
  return { items, highWatermark, nextCursor: rows.length > limit ? highWatermark : null };
}
