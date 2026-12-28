import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { z } from "zod";
import { catalogStream, commerceCatalogItem } from "../../../../../packages/schemas/src/commerce-catalog.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import { commerceSyncContext, commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { channelCatalog, listingView } from "./catalog.ts";
import { issueCursor, readCursor } from "./sync.ts";

const stream = catalogStream.value;
const record = z.object({ kind: z.enum(["article", "listing"]), resourceId: z.uuid() });
const expired = () => new DomainError("CURSOR_EXPIRED", 410);
type Item = z.infer<typeof commerceCatalogItem>;
const keyOf = ({ kind, resourceId }: z.infer<typeof record>) => `${kind}:${resourceId}`;
const syncKey = (access: AuthorizedCommerceChannel) => ({ ...commerceTenant(access.channel), channelId: access.channel.id, stream });

/** Observe native life-cycle and variant changes under the owning project lock. */
export async function refreshCatalog(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel) {
  const criteria = syncKey(access);
  const channel = { ...access.channel, account: { ...access.channel.account, installation: access.installation } };
  const catalog = await channelCatalog(tx, principal.scope, channel, "authorized-connector");
  const items = new Map<string, Item>();
  for (const [resourceId, article] of catalog.articles)
    items.set(`article:${resourceId}`, { kind: "article", resourceId, data: article.view });
  for (const listing of catalog.listings) {
    const article = catalog.articles.get(listing.articleId)!;
    items.set(`listing:${listing.id}`, {
      kind: "listing", resourceId: listing.id, data: listingView(listing, article.version, article.view.variantGroupId),
    });
  }
  const { stream: _stream, ...channelKey } = criteria;
  const [state, entries] = await Promise.all([
    tx.commerceSyncState.findUnique({ where: { workspaceId_projectId_channelId_stream: criteria } }),
    tx.commerceCatalogProjection.findMany({ where: channelKey, orderBy: [{ kind: "asc" }, { resourceId: "asc" }] }),
  ]);
  let head = state?.sourceRevision ?? 0;
  const existing = new Map(entries.map((entry) => [keyOf(record.parse(entry)), entry]));
  const removed: Prisma.CommerceCatalogProjectionWhereInput[] = [];
  const added: Prisma.CommerceCatalogProjectionCreateManyInput[] = [];
  const journal: Prisma.CommerceChannelChangeCreateManyInput[] = [];
  for (const entry of entries) {
    const identity = record.parse(entry);
    if (!items.has(keyOf(identity))) {
      removed.push(identity);
      journal.push({ ...criteria, revision: ++head, operation: "tombstone", payload: identity });
    }
  }
  for (const [key, item] of items) {
    const entry = existing.get(key);
    if (entry && hash(entry.payload) === hash(item)) continue;
    const { kind, resourceId } = item;
    const identity = { ...channelKey, kind, resourceId };
    const revision = ++head;
    if (entry) {
      await tx.commerceCatalogProjection.updateMany({ where: identity, data: { revision, payload: item } });
    } else {
      added.push({ ...identity, revision, payload: item });
    }
    journal.push({ ...criteria, revision, operation: "upsert", payload: item });
  }
  if (removed.length) await tx.commerceCatalogProjection.deleteMany({ where: { ...channelKey, OR: removed } });
  if (added.length) await tx.commerceCatalogProjection.createMany({ data: added });
  if (journal.length) {
    await tx.commerceChannelChange.createMany({ data: journal });
    await tx.commerceSyncState.upsert({
      where: { workspaceId_projectId_channelId_stream: criteria },
      create: { ...criteria, sourceRevision: head }, update: { sourceRevision: head },
    });
  }
  return { items, head };
}

type Projection = Awaited<ReturnType<typeof refreshCatalog>>;
export async function catalogSnapshot(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, projection: Projection, requestRef: string,
) {
  const contextHash = commerceSyncContext(access);
  const where = {
    ...commerceTenant(principal), installationId: access.installation.id,
    channelId: access.channel.id, kind: "article-listing-snapshot", requestRef: hash([access.channel.id, requestRef]),
  };
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous) {
    const result = z.object({ id: z.uuid(), expiresAt: z.iso.datetime(), baseCursor: z.uuid(), schemaRevision: z.literal(1), state: z.literal("applied") }).parse(previous.result);
    if (previous.payloadHash !== contextHash || new Date(result.expiresAt) <= new Date()) throw expired();
    return result;
  }
  const snapshot = await tx.commerceSyncSnapshot.create({ data: {
    ...syncKey(access), contextHash, revision: projection.head,
    cursorId: await issueCursor(tx, access, projection.head, stream),
    payload: [...projection.items.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b))),
    expiresAt: new Date(Date.now() + 86_400_000),
  } });
  const result = { id: snapshot.id, state: "applied", baseCursor: snapshot.cursorId, expiresAt: snapshot.expiresAt.toISOString(), schemaRevision: 1 };
  await tx.commerceInboxReceipt.create({ data: { ...where, payloadHash: contextHash, keyId: principal.keyId, state: "applied", result } });
  return result;
}

export async function catalogSnapshotPage(
  tx: DbTx, access: AuthorizedCommerceChannel, live: Projection, snapshotId: string, after: string | undefined, limit: number,
) {
  const snapshot = await tx.commerceSyncSnapshot.findFirst({
    where: { ...syncKey(access), contextHash: commerceSyncContext(access), id: snapshotId },
  });
  if (!snapshot || snapshot.expiresAt <= new Date()) throw expired();
  const items = z.array(commerceCatalogItem).parse(snapshot.payload);
  const start = after ? items.findIndex((item) => keyOf(item) === after) + 1 : 0;
  if (after && start === 0) throw new DomainError("CURSOR_INVALID", 400);
  const slice = items.slice(start, start + limit);
  const last = slice.at(-1);
  return {
    items: slice.filter((item) => live.items.has(keyOf(item))),
    nextCursor: last && start + limit < items.length ? keyOf(last) : null,
  };
}

export async function catalogDelta(
  tx: DbTx, access: AuthorizedCommerceChannel, projection: Projection, cursor: string, limit: number,
) {
  const after = await readCursor(tx, access, cursor, stream, projection.head);
  const rows = await tx.commerceChannelChange.findMany({
    where: { ...syncKey(access), revision: { gt: after.revision } }, orderBy: { revision: "asc" }, take: limit + 1,
  });
  const results = rows.slice(0, limit);
  const highWatermark = await issueCursor(tx, access, results.at(-1)?.revision ?? after.revision, stream);
  return {
    items: results.map(({ id, revision, operation, payload }) => {
      const identity = record.parse(payload);
      if (operation === "upsert" && projection.items.has(keyOf(identity)))
        return { ...identity, eventId: id, revision, operation, payload: commerceCatalogItem.parse(payload) };
      return { ...identity, eventId: id, revision, operation: "tombstone" };
    }),
    highWatermark, nextCursor: rows.length > limit ? highWatermark : null,
  };
}
