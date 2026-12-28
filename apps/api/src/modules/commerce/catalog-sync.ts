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
export const keyOf = ({ kind, resourceId }: { kind: string; resourceId: string }) => `${kind}:${resourceId}`;
const syncKey = (access: { channel: Pick<AuthorizedCommerceChannel["channel"], "id" | "workspaceId" | "projectId"> }, stream: string) => ({ ...commerceTenant(access.channel), channelId: access.channel.id, stream });

/** Observe native life-cycle and variant changes under the owning project lock. */
export async function refreshCatalog(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel) {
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
  return refreshProjection(tx, access, stream, ["article", "listing"], items);
}

type Identity = { kind: string; resourceId: string };
export async function refreshProjection<T extends Identity & Prisma.InputJsonObject>(
  tx: DbTx, access: Parameters<typeof syncKey>[0], stream: string, kinds: string[], items: Map<string, T>,
  identitySchema: z.ZodType<Identity> = record,
) {
  const criteria = syncKey(access, stream);
  const { stream: _stream, ...channelKey } = criteria;
  const [state, entries] = await Promise.all([
    tx.commerceSyncState.findUnique({ where: { workspaceId_projectId_channelId_stream: criteria } }),
    tx.commerceCatalogProjection.findMany({ where: { ...channelKey, kind: { in: kinds } }, orderBy: [{ kind: "asc" }, { resourceId: "asc" }] }),
  ]);
  let head = state?.sourceRevision ?? 0;
  const existing = new Map(entries.map((entry) => [keyOf(entry), entry]));
  const removed: Prisma.CommerceCatalogProjectionWhereInput[] = [];
  const added: Prisma.CommerceCatalogProjectionCreateManyInput[] = [];
  const journal: Prisma.CommerceChannelChangeCreateManyInput[] = [];
  for (const entry of entries) {
    const identity = { kind: entry.kind, resourceId: entry.resourceId };
    if (!items.has(keyOf(identity))) {
      removed.push(identity);
      journal.push({ ...criteria, revision: ++head, operation: "tombstone", payload: identitySchema.parse(entry.payload) });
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

type Projection<T extends Identity = Item> = { items: Map<string, T>; head: number };
export async function catalogSnapshot<T extends Identity & Prisma.InputJsonObject>(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, projection: Projection<T>, requestRef: string,
  selectedStream = stream as string,
) {
  const contextHash = commerceSyncContext(access);
  const where = {
    ...commerceTenant(principal), installationId: access.installation.id,
    channelId: access.channel.id, kind: `${selectedStream}-snapshot`, requestRef: hash([access.channel.id, requestRef]),
  };
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous) {
    const result = z.object({ id: z.uuid(), expiresAt: z.iso.datetime(), baseCursor: z.uuid(), schemaRevision: z.literal(1), state: z.literal("applied") }).parse(previous.result);
    if (previous.payloadHash !== contextHash || new Date(result.expiresAt) <= new Date()) throw expired();
    return result;
  }
  const snapshot = await tx.commerceSyncSnapshot.create({ data: {
    ...syncKey(access, selectedStream), contextHash, revision: projection.head,
    cursorId: await issueCursor(tx, access, projection.head, selectedStream),
    payload: [...projection.items.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b))),
    expiresAt: new Date(Date.now() + 86_400_000),
  } });
  const result = { id: snapshot.id, state: "applied", baseCursor: snapshot.cursorId, expiresAt: snapshot.expiresAt.toISOString(), schemaRevision: 1 };
  await tx.commerceInboxReceipt.create({ data: { ...where, payloadHash: contextHash, keyId: principal.keyId, state: "applied", result } });
  return result;
}

export async function catalogSnapshotPage<T extends Identity>(
  tx: DbTx, access: AuthorizedCommerceChannel, live: Projection<T>, snapshotId: string, after: string | undefined, limit: number,
  selectedStream: string = stream, itemSchema = commerceCatalogItem as unknown as z.ZodType<T>,
) {
  const snapshot = await tx.commerceSyncSnapshot.findFirst({
    where: { ...syncKey(access, selectedStream), contextHash: commerceSyncContext(access), id: snapshotId },
  });
  if (!snapshot || snapshot.expiresAt <= new Date()) throw expired();
  const items = z.array(itemSchema).parse(snapshot.payload);
  const start = after ? items.findIndex((item) => keyOf(item) === after) + 1 : 0;
  if (after && start === 0) throw new DomainError("CURSOR_INVALID", 400);
  const slice = items.slice(start, start + limit);
  const last = slice.at(-1);
  return {
    items: slice.flatMap((item) => {
      const current = live.items.get(keyOf(item));
      return current ? [selectedStream === stream ? item : current] : [];
    }),
    nextCursor: last && start + limit < items.length ? keyOf(last) : null,
  };
}

export async function catalogDelta<T extends Identity>(
  tx: DbTx, access: AuthorizedCommerceChannel, projection: Projection<T>, cursor: string, limit: number,
  selectedStream: string = stream, itemSchema = commerceCatalogItem as unknown as z.ZodType<T>,
  identitySchema: z.ZodType<Identity> = record,
  visible: (payload: unknown) => boolean = () => true,
) {
  const after = await readCursor(tx, access, cursor, selectedStream, projection.head);
  const rows = await tx.commerceChannelChange.findMany({
    where: { ...syncKey(access, selectedStream), revision: { gt: after.revision } }, orderBy: { revision: "asc" }, take: limit + 1,
  });
  const results = rows.slice(0, limit);
  const highWatermark = await issueCursor(tx, access, results.at(-1)?.revision ?? after.revision, selectedStream);
  return {
    items: results.filter(({ payload }) => visible(payload)).map(({ id, revision, operation, payload }) => {
      const identity = identitySchema.parse(payload);
      const current = projection.items.get(keyOf(identity));
      if (operation === "upsert" && current)
        return { ...identity, eventId: id, revision, operation, payload: selectedStream === stream ? itemSchema.parse(payload) : current };
      return { ...identity, eventId: id, revision, operation: "tombstone" };
    }),
    highWatermark, nextCursor: rows.length > limit ? highWatermark : null,
  };
}
