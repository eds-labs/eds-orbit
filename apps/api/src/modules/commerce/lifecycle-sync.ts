import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { lifecycleKinds, lifecycleMethodView, lifecycleReported, lifecycleShipments, lifecycleStream } from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import { keyOf } from "./catalog-sync.ts";
import { commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { readLifecycleMethods } from "./lifecycle-methods.ts";
import { lifecycleShipmentsForOrder, lifecycleStatus } from "./lifecycle-projections.ts";

export type LifecycleStream = z.infer<typeof lifecycleStream>;
export const lifecycleStreamName = (stream: LifecycleStream) => `lifecycle-${stream}`;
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

function bounded<T>(rows: readonly T[]) {
  if (rows.length > 500) throw new DomainError("COMMERCE_LIFECYCLE_FEED_LIMIT", 409);
  return rows;
}

async function liveItems(tx: DbTx, access: AuthorizedCommerceChannel, stream: LifecycleStream) {
  const tenant = commerceTenant(access.channel);
  const channelId = access.channel.id;
  const scope = { ...tenant, role: "viewer" as const, userId: "commerce_projection" };
  const where = { ...tenant, channelId };
  if (stream === "shipping_methods" || stream === "payment_methods") {
    const kind = stream === "shipping_methods" ? "shipping" : "payment";
    const heads = await tx.commerceOrderMapping.findMany({ where: { ...where, kind }, select: { id: true, externalRef: true }, take: 501 });
    const data = await readLifecycleMethods(tx, scope, channelId, kind);
    const ids = new Map(heads.map(row => [row.externalRef, row.id]));
    return data.map(item => ({ kind: stream, resourceId: ids.get(item.externalRef)!, data: item }));
  }
  if (stream === "shipments") {
    const orders = bounded(await tx.commerceOrderImport.findMany({ where, select: { id: true }, take: 501 }));
    const rows = [];
    for (const { id } of orders) rows.push({ kind: stream, resourceId: id, data: await lifecycleShipmentsForOrder(tx, scope, channelId, id) });
    return rows;
  }
  const kind = eventKinds[stream];
  const events = bounded(await tx.$queryRaw<{ objectRef: string; receiptId: string }[]>`
    SELECT DISTINCT ON ("objectRef") "objectRef", "receiptId"
    FROM "CommerceLifecycleEvent"
    WHERE ("workspaceId","projectId","channelId",kind) = (${tenant.workspaceId}::uuid,${tenant.projectId}::uuid,${channelId}::uuid,${kind})
    ORDER BY "objectRef",sequence DESC LIMIT 501
  `);
  const rows = [];
  for (const row of events) rows.push({ kind: stream, resourceId: row.objectRef, data: await lifecycleStatus(tx, scope, channelId, row.receiptId) });
  return rows;
}

/** Refresh only this authorized stream under the same project transaction as cursor issuance. */
export async function refreshLifecycleFeed(tx: DbTx, access: AuthorizedCommerceChannel, stream: LifecycleStream) {
  const where = { ...commerceTenant(access.channel), channelId: access.channel.id, stream: lifecycleStreamName(stream) };
  const items = new Map((await liveItems(tx, access, stream)).map(item => [keyOf(item), item]));
  const known = await tx.commerceLifecycleProjection.findMany({ where });
  const digests = new Map(known.map(row => [row.resourceId, row.digest]));
  const state = await tx.commerceSyncState.findFirst({ where, select: { sourceRevision: true } });
  let head = state?.sourceRevision ?? 0;
  for (const item of items.values()) {
    const digest = hash(item);
    const previous = digests.get(item.resourceId);
    digests.delete(item.resourceId);
    if (previous === digest) continue;
    const identity = { kind: item.kind, resourceId: item.resourceId };
    await tx.commerceLifecycleProjection.upsert({
      where: { workspaceId_projectId_channelId_stream_resourceId: { ...where, resourceId: item.resourceId } },
      create: { ...where, resourceId: item.resourceId, digest }, update: { digest },
    });
    await tx.commerceChannelChange.create({ data: { ...where, revision: ++head, operation: "upsert", payload: identity } });
  }
  for (const resourceId of digests.keys()) {
    await tx.commerceLifecycleProjection.deleteMany({ where: { ...where, resourceId } });
    await tx.commerceChannelChange.create({ data: { ...where, revision: ++head, operation: "tombstone", payload: { kind: stream, resourceId } } });
  }
  if (head !== (state?.sourceRevision ?? 0)) await tx.commerceSyncState.upsert({
    where: { workspaceId_projectId_channelId_stream: where },
    create: { ...where, sourceRevision: head }, update: { sourceRevision: head },
  });
  return { items, head };
}
