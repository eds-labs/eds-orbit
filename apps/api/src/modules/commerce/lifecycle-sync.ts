import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { lifecycleKinds, lifecycleMethodView, lifecycleReported, lifecycleShipments, lifecycleStream } from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { hash } from "../../platform/shared.ts";
import { createPagedSnapshot, keyOf, projectionDelta, readSnapshotWindow } from "./catalog-sync.ts";
import { commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { readLifecycleMethods } from "./lifecycle-methods.ts";
import { lifecycleShipmentsForOrder, lifecycleStatus } from "./lifecycle-projections.ts";

export type LifecycleStream = z.infer<typeof lifecycleStream>;
export const lifecycleStreamName = (stream: LifecycleStream) => "lifecycle-" + stream;
export const lifecycleIdentity = z.strictObject({ kind: lifecycleStream, resourceId: z.uuid() });
export const lifecycleItem = lifecycleIdentity.extend({
  data: z.union([lifecycleMethodView, lifecycleReported, lifecycleShipments]),
});
export const lifecyclePage = z.strictObject({ items: z.array(lifecycleItem), nextCursor: z.string().nullable() });
export const lifecycleDelta = z.strictObject({
  items: z.array(lifecycleIdentity.extend({
    eventId: z.uuid(), revision: z.int().positive(), operation: z.enum(["upsert", "tombstone"]), payload: lifecycleItem.optional(),
  })), highWatermark: z.uuid(), nextCursor: z.uuid().nullable(),
});
const eventKinds: Record<Exclude<LifecycleStream, "shipping_methods" | "payment_methods" | "shipments">, z.infer<typeof lifecycleKinds>> = {
  payments: "payment", refunds: "refund", fees: "fee", cancellations: "cancellation", returns: "return",
};
const batch = 200;
type Item = z.infer<typeof lifecycleItem>;
const criteria = (access: AuthorizedCommerceChannel, stream: LifecycleStream) =>
  ({ ...commerceTenant(access.channel), channelId: access.channel.id, stream: lifecycleStreamName(stream) });
const methods = (stream: LifecycleStream) => stream === "shipping_methods" || stream === "payment_methods";

async function liveItems(tx: DbTx, access: AuthorizedCommerceChannel, stream: LifecycleStream, ids?: string[]) {
  const tenant = commerceTenant(access.channel);
  const channelId = access.channel.id;
  const scope = { ...tenant, role: "viewer" as const, userId: "commerce_projection" };
  const where = { ...tenant, channelId };
  const rows: Item[] = [];
  if (stream === "shipping_methods" || stream === "payment_methods") {
    const kind = stream === "shipping_methods" ? "shipping" : "payment";
    const data = await readLifecycleMethods(tx, scope, channelId, kind);
    const heads = await tx.commerceOrderMapping.findMany({ where: { ...where, kind }, select: { id: true, externalRef: true }, take: 500 });
    const byReference = new Map(heads.map(row => [row.externalRef, row.id]));
    for (const item of data) {
      const resourceId = byReference.get(item.externalRef);
      if (resourceId && (!ids || ids.includes(resourceId))) rows.push({ kind: stream, resourceId, data: item });
    }
  } else if (ids?.length && stream === "shipments") {
    await assertModuleEnabled(tx, scope, "sales");
    await assertModuleEnabled(tx, scope, "logistics");
    const orders = await tx.commerceOrderImport.findMany({ where: { ...where, id: { in: ids } }, select: { id: true, orderId: true } });
    for (const order of orders) {
      const data = order.orderId ? await lifecycleShipmentsForOrder(tx, scope, channelId, order.id)
        : lifecycleShipments.parse({ orderRef: order.id, fulfillment: "none", readiness: null, items: [] });
      rows.push({ kind: stream, resourceId: order.id, data });
    }
  } else if (ids?.length && stream !== "shipments") {
    const events = await tx.$queryRaw<{ objectRef: string; receiptId: string }[]>`
      SELECT DISTINCT ON ("objectRef") "objectRef", "receiptId"
      FROM "CommerceLifecycleEvent"
      WHERE ("workspaceId","projectId","channelId",kind) = (${tenant.workspaceId}::uuid,${tenant.projectId}::uuid,${channelId}::uuid,${eventKinds[stream]})
        AND "objectRef" = ANY(${ids}::uuid[])
      ORDER BY "objectRef",sequence DESC
    `;
    for (const row of events) rows.push({ kind: stream, resourceId: row.objectRef, data: await lifecycleStatus(tx, scope, channelId, row.receiptId) });
  }
  return new Map(rows.map(item => [keyOf(item), item]));
}

async function reconcileBatch(tx: DbTx, where: ReturnType<typeof criteria>, stream: LifecycleStream, items: Map<string, Item>, head: number, ids?: string[]) {
  const known = await tx.commerceLifecycleProjection.findMany({
    where: { ...where, ...(ids && { resourceId: { in: ids } }) }, orderBy: { resourceId: "asc" },
  });
  const digests = new Map(known.map(row => [row.resourceId, row.digest]));
  const added: Prisma.CommerceLifecycleProjectionCreateManyInput[] = [];
  const changes: Prisma.CommerceChannelChangeCreateManyInput[] = [];
  for (const item of items.values()) {
    const resourceId = item.resourceId;
    const digest = hash(item);
    const previous = digests.get(resourceId);
    digests.delete(resourceId);
    if (previous === digest) continue;
    if (previous) {
      await tx.commerceLifecycleProjection.update({
        where: { workspaceId_projectId_channelId_stream_resourceId: { ...where, resourceId } }, data: { digest },
      });
    } else added.push({ ...where, resourceId, digest });
    changes.push({ ...where, revision: ++head, operation: "upsert", payload: { kind: item.kind, resourceId } });
  }
  if (digests.size) {
    await tx.commerceLifecycleProjection.deleteMany({ where: { ...where, resourceId: { in: [...digests.keys()] } } });
    for (const resourceId of digests.keys()) {
      changes.push({ ...where, revision: ++head, operation: "tombstone", payload: { kind: stream, resourceId } });
    }
  }
  if (added.length) await tx.commerceLifecycleProjection.createMany({ data: added });
  if (changes.length) await tx.commerceChannelChange.createMany({ data: changes });
  return head;
}

async function initialIdentities(tx: DbTx, where: ReturnType<typeof criteria>, stream: LifecycleStream, after?: string) {
  const { workspaceId, projectId, channelId } = where;
  const tenant = Prisma.sql`(${workspaceId}::uuid, ${projectId}::uuid, ${channelId}::uuid)`;
  const sources = stream === "shipments"
    ? Prisma.sql`SELECT id AS "resourceId" FROM "CommerceOrderImport" WHERE ("workspaceId", "projectId", "channelId") = ${tenant}
        ${after ? Prisma.sql`AND id > ${after}::uuid` : Prisma.empty} ORDER BY id LIMIT ${batch}`
    : Prisma.sql`SELECT DISTINCT "objectRef" AS "resourceId" FROM "CommerceLifecycleEvent"
        WHERE ("workspaceId", "projectId", "channelId") = ${tenant} AND kind = ${eventKinds[stream as keyof typeof eventKinds]}
        ${after ? Prisma.sql`AND "objectRef" > ${after}::uuid` : Prisma.empty} ORDER BY "objectRef" LIMIT ${batch}`;
  return tx.$queryRaw<{ resourceId: string }[]>`
    SELECT "resourceId" FROM (
      (${sources})
      UNION
      (SELECT "resourceId" FROM "CommerceLifecycleProjection"
      WHERE ("workspaceId", "projectId", "channelId") = ${tenant} AND stream = ${where.stream}
        ${after ? Prisma.sql`AND "resourceId" > ${after}::uuid` : Prisma.empty}
      ORDER BY "resourceId" LIMIT ${batch})
    ) AS identities ORDER BY "resourceId" LIMIT ${batch}
  `;
}

/** Consume transactional, coalesced identities under the same project lock as the cursor. */
export async function refreshLifecycleFeed(tx: DbTx, access: AuthorizedCommerceChannel, stream: LifecycleStream) {
  const where = criteria(access, stream);
  const unique = { workspaceId_projectId_channelId_stream: where };
  const state = await tx.commerceSyncState.findUnique({ where: unique, select: { sourceRevision: true, lifecycleIndexed: true } });
  let head = state?.sourceRevision ?? 0;
  if (methods(stream)) {
    const items = await liveItems(tx, access, stream);
    head = await reconcileBatch(tx, where, stream, items, head);
  } else if (!state?.lifecycleIndexed) {
    let after: string | undefined;
    while (true) {
      const candidates = await initialIdentities(tx, where, stream, after);
      if (!candidates.length) break;
      const ids = candidates.map(row => row.resourceId);
      head = await reconcileBatch(tx, where, stream, await liveItems(tx, access, stream, ids), head, ids);
      if (ids.length < batch) break;
      after = ids.at(-1);
    }
  } else {
    while (true) {
      const candidates = await tx.commerceLifecycleDirty.findMany({ where, orderBy: { resourceId: "asc" }, take: batch, select: { resourceId: true } });
      if (!candidates.length) break;
      const ids = candidates.map(row => row.resourceId);
      head = await reconcileBatch(tx, where, stream, await liveItems(tx, access, stream, ids), head, ids);
      await tx.commerceLifecycleDirty.deleteMany({ where: { ...where, resourceId: { in: ids } } });
      if (ids.length < batch) break;
    }
  }
  const lifecycleIndexed = !methods(stream);
  if (head !== (state?.sourceRevision ?? 0) || lifecycleIndexed !== (state?.lifecycleIndexed ?? false)) {
    await tx.commerceSyncState.upsert({ where: unique,
      create: { ...where, sourceRevision: head, lifecycleIndexed }, update: { sourceRevision: head, lifecycleIndexed },
    });
  }
  return head;
}

export function lifecycleSnapshot(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, stream: LifecycleStream, head: number, requestRef: string) {
  const where = criteria(access, stream);
  return createPagedSnapshot(tx, principal, access, head, requestRef, where.stream, async snapshotId => {
    let after: string | undefined;
    while (true) {
      const identities: { resourceId: string }[] = await tx.commerceLifecycleProjection.findMany({
        where: { ...where, ...(after && { resourceId: { gt: after } }) },
        orderBy: { resourceId: "asc" }, take: batch, select: { resourceId: true },
      });
      if (!identities.length) break;
      await tx.commerceSyncSnapshotEntry.createMany({ data: identities.map(({ resourceId }) => ({
        ...commerceTenant(access.channel), snapshotId, entryKey: keyOf({ kind: stream, resourceId }),
        payload: { kind: stream, resourceId },
      })) });
      if (identities.length < batch) break;
      after = identities.at(-1)!.resourceId;
    }
  });
}

export async function readLifecycleSnapshotPage(tx: DbTx, access: AuthorizedCommerceChannel, stream: LifecycleStream, snapshotId: string, after: string | undefined, limit: number) {
  const window = await readSnapshotWindow(tx, access, snapshotId, lifecycleStreamName(stream), after, limit, lifecycleIdentity.strip());
  const current = await liveItems(tx, access, stream, window.items.map(item => item.resourceId));
  return { items: window.items.flatMap(item => current.get(keyOf(item)) ?? []), nextCursor: window.nextCursor };
}

export function readLifecycleChanges(tx: DbTx, access: AuthorizedCommerceChannel, stream: LifecycleStream, head: number, cursor: string, limit: number) {
  return projectionDelta(tx, access, head, cursor, limit, lifecycleStreamName(stream), lifecycleItem, lifecycleIdentity,
    identities => liveItems(tx, access, stream, identities.map(item => item.resourceId)));
}
