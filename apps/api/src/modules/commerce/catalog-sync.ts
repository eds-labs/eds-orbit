import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { z } from "zod";
import { catalogStream, commerceCatalogItem } from "../../../../../packages/schemas/src/commerce-catalog.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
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

const catalogBatch = 200;
const catalogKinds = ["article", "listing"];
const channelView = (access: AuthorizedCommerceChannel) =>
  ({ ...access.channel, account: { ...access.channel.account, installation: access.installation } });

async function catalogIdentities(tx: DbTx, access: AuthorizedCommerceChannel, after?: string) {
  const { workspaceId, projectId, id } = access.channel;
  const tenant = Prisma.sql`(${workspaceId}::uuid, ${projectId}::uuid, ${id}::uuid)`;
  return tx.$queryRaw<{ articleId: string }[]>`
    SELECT "articleId" FROM (
      (SELECT a."subjectId" AS "articleId" FROM "CommerceArticleAssignment" a
       WHERE (a."workspaceId", a."projectId", a."channelId") = ${tenant} AND a."subjectKind" = 'article' AND a.status = 'active'
         ${after ? Prisma.sql`AND a."subjectId" > ${after}::uuid` : Prisma.empty}
       ORDER BY a."subjectId" LIMIT ${catalogBatch})
      UNION
      (SELECT DISTINCT v."articleId" FROM "CommerceArticleAssignment" a
       JOIN "InventoryVariant" v ON (v."workspaceId", v."projectId", v."groupId") = (a."workspaceId", a."projectId", a."subjectId")
       WHERE (a."workspaceId", a."projectId", a."channelId") = ${tenant} AND a."subjectKind" = 'variant-group' AND a.status = 'active'
         ${after ? Prisma.sql`AND v."articleId" > ${after}::uuid` : Prisma.empty}
       ORDER BY v."articleId" LIMIT ${catalogBatch})
      UNION
      (SELECT "resourceId" AS "articleId" FROM "CommerceCatalogProjection" p
       WHERE (p."workspaceId", p."projectId", p."channelId") = ${tenant} AND kind = 'article'
         ${after ? Prisma.sql`AND "resourceId" > ${after}::uuid` : Prisma.empty}
       ORDER BY "resourceId" LIMIT ${catalogBatch})
    ) AS identities ORDER BY "articleId" LIMIT ${catalogBatch}
  `;
}

async function markTimeDependentArticles(tx: DbTx, access: AuthorizedCommerceChannel, checked: Date, now: Date) {
  const { workspaceId, projectId, id } = access.channel;
  const tenant = Prisma.sql`(${workspaceId}::uuid, ${projectId}::uuid)`;
  await tx.$executeRaw`
    INSERT INTO "CommerceCatalogDirty" ("workspaceId", "projectId", "channelId", "articleId")
    SELECT ${workspaceId}::uuid, ${projectId}::uuid, ${id}::uuid, changed."articleId" FROM (
      SELECT "articleId" FROM "InventoryCountryRuleRevision"
      WHERE ("workspaceId", "projectId") = ${tenant} AND NOT deleted
        AND (("startAt" > ${checked} AND "startAt" <= ${now}) OR ("endAt" > ${checked} AND "endAt" <= ${now}))
      UNION
      SELECT c."articleId" FROM "InventoryRecallRevision" r
      JOIN "InventoryRecallArticle" c ON (c."workspaceId", c."projectId", c."revisionId") = (r."workspaceId", r."projectId", r.id)
      WHERE (r."workspaceId", r."projectId") = ${tenant} AND r.hold AND r."effectiveAt" > ${checked} AND r."effectiveAt" <= ${now}
    ) AS changed ON CONFLICT DO NOTHING
  `;
}

async function projectCatalogArticles(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, ids: string[]) {
  const catalog = await channelCatalog(tx, principal.scope, channelView(access), "authorized-connector", ids);
  const items = new Map<string, Item>();
  for (const [resourceId, article] of catalog.articles) {
    const item = { kind: "article" as const, resourceId, data: article.view };
    items.set(keyOf(item), item);
  }
  for (const listing of catalog.listings) {
    const article = catalog.articles.get(listing.articleId)!;
    const item = { kind: "listing" as const, resourceId: listing.id, data: listingView(listing, article.version, article.view.variantGroupId) };
    items.set(keyOf(item), item);
  }
  const channel = access.channel;
  const old = await tx.$queryRaw<{ resourceId: string }[]>`
    SELECT "resourceId" FROM "CommerceCatalogProjection"
    WHERE ("workspaceId", "projectId", "channelId") = (${channel.workspaceId}::uuid, ${channel.projectId}::uuid, ${channel.id}::uuid)
      AND kind = 'listing' AND (payload#>>'{data,articleId}') = ANY(${ids}::text[])
  `;
  return refreshProjection(tx, access, stream, catalogKinds, items, record, { OR: [
    { kind: "article", resourceId: { in: ids } },
    { kind: "listing", resourceId: { in: old.map(row => row.resourceId) } },
  ] });
}

/** Use the native article eligibility model after transactional invalidation. */
export async function refreshCatalog(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel) {
  await assertModuleEnabled(tx, principal.scope, "inventory");
  const channel = channelView(access);
  const where = syncKey(access, stream);
  const stateKey = { workspaceId_projectId_channelId_stream: where };
  const state = await tx.commerceSyncState.findUnique({ where: stateKey });
  let head = state?.sourceRevision ?? 0;
  const catalogContextHash = hash([channel.status, channel.accessRevision, channel.account.revision, channel.account.installation.revision]);
  const catalogCheckedAt = new Date();
  if (state?.catalogContextHash !== catalogContextHash || !state.catalogCheckedAt) {
    let after: string | undefined;
    while (true) {
      const rows = await catalogIdentities(tx, access, after);
      if (!rows.length) break;
      head = (await projectCatalogArticles(tx, principal, access, rows.map(row => row.articleId))).head;
      if (rows.length < catalogBatch) break;
      after = rows.at(-1)!.articleId;
    }
    // The full rebuild includes both existing visible items and the current source.
    const { stream: _stream, ...channelKey } = where;
    await tx.commerceCatalogDirty.deleteMany({ where: channelKey });
  } else {
    await markTimeDependentArticles(tx, access, state.catalogCheckedAt, catalogCheckedAt);
    const { stream: _stream, ...channelKey } = where;
    while (true) {
      const rows = await tx.commerceCatalogDirty.findMany({ where: channelKey, orderBy: { articleId: "asc" }, take: catalogBatch });
      if (!rows.length) break;
      const ids = rows.map(row => row.articleId);
      head = (await projectCatalogArticles(tx, principal, access, ids)).head;
      await tx.commerceCatalogDirty.deleteMany({ where: { ...channelKey, articleId: { in: ids } } });
      if (rows.length < catalogBatch) break;
    }
  }
  await tx.commerceSyncState.upsert({ where: stateKey,
    create: { ...where, sourceRevision: head, catalogCheckedAt, catalogContextHash }, update: { catalogCheckedAt, catalogContextHash },
  });
  return head;
}
type Identity = { kind: string; resourceId: string };
export async function refreshProjection<T extends Identity & Prisma.InputJsonObject>(
  tx: DbTx, access: Parameters<typeof syncKey>[0], stream: string, kinds: string[], items: Map<string, T>,
  identitySchema: z.ZodType<Identity> = record, selection?: Prisma.CommerceCatalogProjectionWhereInput,
) {
  const criteria = syncKey(access, stream);
  const { stream: _stream, ...channelKey } = criteria;
  const [state, entries] = await Promise.all([
    tx.commerceSyncState.findUnique({ where: { workspaceId_projectId_channelId_stream: criteria } }),
    tx.commerceCatalogProjection.findMany({ where: { ...channelKey, kind: { in: kinds }, ...selection }, orderBy: [{ kind: "asc" }, { resourceId: "asc" }] }),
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

const snapshotWriteBatch = 512;

export async function loadStoredProjection<T extends Identity>(tx: DbTx, access: AuthorizedCommerceChannel, identities: Identity[], schema: z.ZodType<T>) {
  if (!identities.length) return new Map<string, T>();
  const rows = await tx.commerceCatalogProjection.findMany({ where: {
    ...commerceTenant(access.channel), channelId: access.channel.id,
    OR: identities.map(({ kind, resourceId }) => ({ kind, resourceId })),
  }, select: { payload: true } });
  const items = rows.map(row => schema.parse(row.payload));
  return new Map(items.map(item => [keyOf(item), item]));
}

export function storedProjectionSnapshot<T extends Identity & Prisma.InputJsonObject>(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, head: number, requestRef: string,
  selectedStream: string, kinds: readonly string[], schema: z.ZodType<T>,
) {
  const scope = commerceTenant(access.channel);
  return createPagedSnapshot(tx, principal, access, head, requestRef, selectedStream, async snapshotId => {
    for (const kind of kinds) {
      let after: string | undefined;
      while (true) {
        const rows: { resourceId: string; payload: Prisma.JsonValue }[] = await tx.commerceCatalogProjection.findMany({
          where: { ...scope, channelId: access.channel.id, kind, ...(after && { resourceId: { gt: after } }) },
          orderBy: { resourceId: "asc" }, take: snapshotWriteBatch, select: { resourceId: true, payload: true },
        });
        if (!rows.length) break;
        await tx.commerceSyncSnapshotEntry.createMany({ data: rows.map(({ resourceId, payload }) => ({
          ...scope, snapshotId, entryKey: keyOf({ kind, resourceId }), payload: schema.parse(payload),
        })) });
        if (rows.length < snapshotWriteBatch) break;
        after = rows.at(-1)!.resourceId;
      }
    }
  });
}

export function makeCatalogSnapshot(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, head: number, requestRef: string) {
  return storedProjectionSnapshot(tx, principal, access, head, requestRef, stream, catalogKinds, commerceCatalogItem);
}

export async function readCatalogSnapshotPage(tx: DbTx, access: AuthorizedCommerceChannel, snapshotId: string, after: string | undefined, limit: number) {
  const window = await readSnapshotWindow(tx, access, snapshotId, stream, after, limit, commerceCatalogItem);
  const current = await loadStoredProjection(tx, access, window.items, commerceCatalogItem);
  return { items: window.items.filter(item => current.has(keyOf(item))), nextCursor: window.nextCursor };
}

export function readCatalogDelta(tx: DbTx, access: AuthorizedCommerceChannel, head: number, cursor: string, limit: number) {
  return projectionDelta(tx, access, head, cursor, limit, stream, commerceCatalogItem, record,
    identities => loadStoredProjection(tx, access, identities, commerceCatalogItem));
}
export async function createPagedSnapshot(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, head: number, requestRef: string,
  selectedStream: string, writeEntries: (snapshotId: string) => Promise<void>,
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
    ...syncKey(access, selectedStream), contextHash, revision: head,
    cursorId: await issueCursor(tx, access, head, selectedStream),
    // Keep an explicit marker so an older reader cannot mistake a paged snapshot for an empty one.
    payload: { format: "paged" }, paged: true,
    expiresAt: new Date(Date.now() + 86_400_000),
  } });
  await writeEntries(snapshot.id);
  const result = { id: snapshot.id, state: "applied", baseCursor: snapshot.cursorId, expiresAt: snapshot.expiresAt.toISOString(), schemaRevision: 1 };
  await tx.commerceInboxReceipt.create({ data: { ...where, payloadHash: contextHash, keyId: principal.keyId, state: "applied", result } });
  return result;
}

/** Window the fixed membership before consulting live visibility and payload. */
export async function readSnapshotWindow<T extends Identity>(
  tx: DbTx, access: AuthorizedCommerceChannel, snapshotId: string, selectedStream: string,
  after: string | undefined, limit: number, itemSchema: z.ZodType<T>,
) {
  const where = { ...syncKey(access, selectedStream), contextHash: commerceSyncContext(access), id: snapshotId };
  const snapshot = await tx.commerceSyncSnapshot.findFirst({ where, select: { expiresAt: true, paged: true } });
  if (!snapshot || snapshot.expiresAt <= new Date()) throw expired();
  if (!snapshot.paged) {
    const stored = await tx.commerceSyncSnapshot.findFirstOrThrow({ where, select: { payload: true } });
    const items = z.array(itemSchema).parse(stored.payload);
    const start = after ? items.findIndex(item => keyOf(item) === after) + 1 : 0;
    if (after && start === 0) throw new DomainError("CURSOR_INVALID", 400);
    const page = items.slice(start, start + limit);
    const last = page.at(-1);
    return { items: page, nextCursor: last && start + limit < items.length ? keyOf(last) : null };
  }
  const scope = { ...commerceTenant(access.channel), snapshotId };
  if (after && !await tx.commerceSyncSnapshotEntry.findUnique({
    where: { workspaceId_projectId_snapshotId_entryKey: { ...scope, entryKey: after } },
    select: { entryKey: true },
  })) throw new DomainError("CURSOR_INVALID", 400);
  const rows = await tx.commerceSyncSnapshotEntry.findMany({
    where: { ...scope, ...(after && { entryKey: { gt: after } }) },
    orderBy: { entryKey: "asc" }, take: limit + 1, select: { entryKey: true, payload: true },
  });
  const page = rows.slice(0, limit);
  return { items: page.map(row => itemSchema.parse(row.payload)), nextCursor: rows.length > limit ? page.at(-1)!.entryKey : null };
}

export async function projectionDelta<T extends Identity>(
  tx: DbTx, access: AuthorizedCommerceChannel, head: number, cursor: string, limit: number,
  selectedStream: string, itemSchema: z.ZodType<T>, identitySchema: z.ZodType<Identity>,
  load: (identities: Identity[]) => Promise<Map<string, T>>,
  visible: (payload: unknown) => boolean = () => true,
) {
  const after = await readCursor(tx, access, cursor, selectedStream, head);
  const rows = await tx.commerceChannelChange.findMany({
    where: { ...syncKey(access, selectedStream), revision: { gt: after.revision } }, orderBy: { revision: "asc" }, take: limit + 1,
  });
  const results = rows.slice(0, limit);
  const highWatermark = await issueCursor(tx, access, results.at(-1)?.revision ?? after.revision, selectedStream);
  const accepted = results.filter(({ payload }) => visible(payload)).map(row => ({ ...row, identity: identitySchema.parse(row.payload) }));
  const items = await load(accepted.filter(row => row.operation === "upsert").map(row => row.identity));
  return {
    items: accepted.map(({ id, revision, operation, payload, identity }) => {
      const current = items.get(keyOf(identity));
      if (operation === "upsert" && current)
        return { ...identity, eventId: id, revision, operation, payload: selectedStream === stream ? itemSchema.parse(payload) : current };
      return { ...identity, eventId: id, revision, operation: "tombstone" };
    }),
    highWatermark, nextCursor: rows.length > limit ? highWatermark : null,
  };
}
