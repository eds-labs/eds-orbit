import { scoped, Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceChannelView, commerceCheckpoint, commerceReconciliationRequest, commerceSyncFailure } from "../../../../../packages/schemas/src/commerce.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { commerceSyncContext, commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { receiptView } from "./discovery.ts";
import { channelPayload, channelProfileStream, commerceConflict, commerceNotFound } from "./records.ts";

const day = 86_400_000;
const retention = 30 * day;
const expired = () => new DomainError("CURSOR_EXPIRED", 410);

export function publicChannel(access: AuthorizedCommerceChannel) {
  const sync = access.channel.sync[0];
  return commerceChannelView.parse({
    ...channelPayload(access.channel), effectiveCapabilities: access.effective,
    sync: sync ? {
      appliedRevision: sync.appliedRevision,
      lastAttemptAt: sync.lastAttemptAt?.toISOString() ?? null,
      lastSuccessAt: sync.lastSuccessAt?.toISOString() ?? null,
      errorCode: sync.errorCode, nextRetryAt: sync.nextRetryAt?.toISOString() ?? null,
    } : null,
  });
}

function syncKey(access: AuthorizedCommerceChannel, stream: string = channelProfileStream) {
  return { ...commerceTenant(access.channel), channelId: access.channel.id, stream };
}

const syncStateKey = (access: AuthorizedCommerceChannel, stream: string) =>
  syncKey(access, stream === "price" && access.priceExposure ? `price:${commerceSyncContext(access)}` : stream);

export async function issueCursor(tx: DbTx, access: AuthorizedCommerceChannel, revision: number, stream: string = channelProfileStream) {
  const where = { ...syncKey(access, stream), contextHash: commerceSyncContext(access), revision };
  const existing = await tx.commerceSyncCursor.findFirst({ where });
  if (existing && existing.expiresAt > new Date()) return existing.id;
  if (existing) await tx.commerceSyncCursor.deleteMany({ where: { ...where, id: existing.id } });
  return (await tx.commerceSyncCursor.create({ data: { ...where, expiresAt: new Date(Date.now() + retention) } })).id;
}

export async function readCursor(
  tx: DbTx, access: AuthorizedCommerceChannel, id: string,
  stream: string = channelProfileStream, head = access.channel.revision,
) {
  const cursor = await tx.commerceSyncCursor.findFirst({
    where: { ...syncKey(access, stream), contextHash: commerceSyncContext(access), id },
  });
  if (!cursor || cursor.expiresAt <= new Date()) throw expired();
  const first = await tx.commerceChannelChange.findFirst({
    where: syncKey(access, stream), orderBy: { revision: "asc" }, select: { revision: true },
  });
  if (cursor.revision < head && (!first || cursor.revision < first.revision - 1))
    throw expired();
  return cursor;
}

export async function makeSnapshot(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, requestRef: string) {
  const where = receiptKey(principal, access, "snapshot", requestRef);
  const contextHash = commerceSyncContext(access);
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous) {
    if (previous.payloadHash !== contextHash || typeof previous.result !== "object" || previous.result === null ||
        Array.isArray(previous.result) || typeof previous.result.id !== "string" ||
        typeof previous.result.expiresAt !== "string" || new Date(previous.result.expiresAt) <= new Date())
      throw expired();
    return previous.result;
  }
  const revision = access.channel.revision;
  const snapshot = await tx.commerceSyncSnapshot.create({ data: {
    ...syncKey(access), contextHash: commerceSyncContext(access), revision,
    cursorId: await issueCursor(tx, access, revision), payload: publicChannel(access),
    expiresAt: new Date(Date.now() + day),
  } });
  const result = { id: snapshot.id, state: "applied", baseCursor: snapshot.cursorId, expiresAt: snapshot.expiresAt.toISOString(), schemaRevision: 1 };
  await tx.commerceInboxReceipt.create({ data: {
    ...where, payloadHash: contextHash, keyId: principal.keyId, state: "applied", result,
  } });
  return result;
}

export async function snapshotItems(tx: DbTx, access: AuthorizedCommerceChannel, snapshotId: string) {
  const snapshot = await tx.commerceSyncSnapshot.findFirst({
    where: { ...syncKey(access), contextHash: commerceSyncContext(access), id: snapshotId },
  });
  if (!snapshot || snapshot.expiresAt <= new Date()) throw expired();
  return {
    items: [{ resourceId: access.channel.id, revision: snapshot.revision, payload: commerceChannelView.parse(snapshot.payload) }],
    nextCursor: null,
  };
}

export async function channelChanges(tx: DbTx, access: AuthorizedCommerceChannel, cursorId: string, limit: number) {
  const after = await readCursor(tx, access, cursorId);
  const rows = await tx.commerceChannelChange.findMany({
    where: {
      ...syncKey(access), revision: { gt: after.revision },
      ...(access.channel.status !== "active" && { operation: "tombstone", revision: { gt: after.revision, equals: access.channel.revision } }),
    },
    orderBy: { revision: "asc" }, take: limit + 1,
  });
  const result = rows.slice(0, limit);
  const highWatermark = await issueCursor(tx, access, result.at(-1)?.revision ?? after.revision);
  return {
    items: result.map((row) => ({
      eventId: row.id, resourceId: row.channelId, revision: row.revision, operation: row.operation,
      ...(row.operation === "upsert" ? { payload: {
        resourceId: row.channelId, revision: row.revision,
        payload: commerceChannelView.parse({
          ...(row.payload as Record<string, unknown>), effectiveCapabilities: access.effective, sync: null,
        }),
      } } : {}),
    })),
    // A client may only checkpoint a position actually returned.
    highWatermark, nextCursor: rows.length > limit ? highWatermark : null,
  };
}

function syncReceiptKind(access: AuthorizedCommerceChannel, kind: string) {
  return kind.startsWith("price-") && access.priceExposure ? `${kind}:${commerceSyncContext(access)}` : kind;
}

function receiptKey(principal: ApiPrincipal, access: AuthorizedCommerceChannel, kind: string, requestRef: string) {
  return {
    ...commerceTenant(principal), installationId: access.installation.id,
    channelId: access.channel.id, kind: syncReceiptKind(access, kind), requestRef: hash([access.channel.id, requestRef]),
  };
}

export async function saveCheckpoint(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, raw: unknown) {
  return saveStreamCheckpoint(tx, principal, access, commerceCheckpoint.parse(raw), access.channel.revision);
}

export async function saveStreamCheckpoint(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel,
  input: { stream: string; appliedCursor: string; checkpointRef: string }, head: number,
) {
  const cursor = await readCursor(tx, access, input.appliedCursor, input.stream, head);
  const where = receiptKey(principal, access, input.stream === channelProfileStream ? "checkpoint" : `${input.stream}-checkpoint`, input.checkpointRef);
  const payloadHash = hash(input);
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous) {
    if (previous.payloadHash !== payloadHash) throw commerceConflict();
    return receiptView(previous);
  }
  const key = syncStateKey(access, input.stream);
  const state = await tx.commerceSyncState.findFirst({ where: key });
  if (state && cursor.revision < state.appliedRevision) throw commerceConflict();
  const now = new Date();
  const data = {
    appliedRevision: cursor.revision, lastAttemptAt: now, lastSuccessAt: now,
    ...(cursor.revision === head && { errorCode: null, nextRetryAt: null }),
  };
  await tx.commerceSyncState.upsert({
    where: { workspaceId_projectId_channelId_stream: key }, create: { ...key, ...data }, update: data,
  });
  await tx.commercePlatformAccount.updateMany({
    where: { ...commerceTenant(principal), id: access.channel.accountId }, data: { lastSuccessAt: now },
  });
  const receipt = await tx.commerceInboxReceipt.create({ data: { ...where, payloadHash, keyId: principal.keyId, state: "applied" } });
  await audit(tx, principal.scope, "commerce.sync.checkpoint", receipt.id, { channelId: access.channel.id, revision: cursor.revision });
  return receiptView(receipt);
}

export async function reportSyncFailure(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, raw: unknown) {
  const input = commerceSyncFailure.parse(raw);
  return reportStreamFailure(tx, principal, access, input, access.channel.revision);
}

export async function reportStreamFailure(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel,
  input: Omit<ReturnType<typeof commerceSyncFailure.parse>, "stream"> & { stream: string }, head: number,
) {
  const where = receiptKey(principal, access, input.stream === channelProfileStream ? "failure" : `${input.stream}-failure`, input.eventRef);
  const payloadHash = hash(input);
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous) {
    if (previous.payloadHash !== payloadHash) throw commerceConflict();
    return receiptView(previous);
  }
  const key = syncStateKey(access, input.stream);
  const state = await tx.commerceSyncState.findFirst({ where: key });
  if (input.expectedRevision !== head || (state && state.appliedRevision >= input.expectedRevision))
    throw commerceConflict();
  const now = new Date();
  const status = {
    lastAttemptAt: now, errorCode: input.errorCode,
    nextRetryAt: input.retryAfterSeconds ? new Date(now.getTime() + input.retryAfterSeconds * 1_000) : null,
  };
  await tx.commerceSyncState.upsert({
    where: { workspaceId_projectId_channelId_stream: key }, create: { ...key, ...status }, update: status,
  });
  const result = await tx.commerceInboxReceipt.create({ data: {
    ...where, payloadHash, keyId: principal.keyId, state: "applied", errorCode: input.errorCode,
  } });
  await audit(tx, principal.scope, "commerce.sync.failure_reported", result.id, { channelId: access.channel.id, errorCode: input.errorCode });
  return receiptView(result);
}

type ReconcileResult = { comparedRevision: number; behind: boolean; needsSnapshot: boolean };

export function reconciliationView(row: Parameters<typeof receiptView>[0] & { result: Prisma.JsonValue }, stream: string = channelProfileStream) {
  return { ...receiptView(row), stream, result: row.result as ReconcileResult | null };
}

export async function reconcileChannel(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, raw: unknown) {
  return reconcileStream(tx, principal, access, commerceReconciliationRequest.parse(raw), access.channel.revision);
}

export async function reconcileStream(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel,
  input: { stream: string; appliedCursor?: string; reconciliationRef: string }, head: number,
) {
  const where = receiptKey(principal, access, input.stream === channelProfileStream ? "reconciliation" : `${input.stream}-reconciliation`, input.reconciliationRef);
  const payloadHash = hash(input);
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous) {
    if (previous.payloadHash !== payloadHash) throw commerceConflict();
    return reconciliationView(previous, input.stream);
  }
  let position = 0;
  let needsSnapshot = !input.appliedCursor;
  if (input.appliedCursor) {
    try {
      position = (await readCursor(tx, access, input.appliedCursor, input.stream, head)).revision;
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== "CURSOR_EXPIRED") throw error;
      needsSnapshot = true;
    }
  }
  const result = { comparedRevision: head, behind: position < head, needsSnapshot };
  const key = syncStateKey(access, input.stream);
  const status = {
    lastAttemptAt: new Date(),
    ...(needsSnapshot ? { errorCode: "CURSOR_EXPIRED", nextRetryAt: null }
      : !result.behind ? { errorCode: null, nextRetryAt: null } : {}),
  };
  await tx.commerceSyncState.upsert({
    where: { workspaceId_projectId_channelId_stream: key }, create: { ...key, ...status }, update: status,
  });
  const receipt = await tx.commerceInboxReceipt.create({ data: { ...where, payloadHash, keyId: principal.keyId, state: "applied", result } });
  await audit(tx, principal.scope, "commerce.sync.reconciled", receipt.id, { channelId: access.channel.id, ...result });
  return reconciliationView(receipt, input.stream);
}

export async function readReconciliation(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, receiptId: string, stream: string = channelProfileStream) {
  const row = await tx.commerceInboxReceipt.findFirst({
    where: {
      ...commerceTenant(principal), id: receiptId, channelId: access.channel.id,
      installationId: access.installation.id, kind: syncReceiptKind(access, stream === channelProfileStream ? "reconciliation" : `${stream}-reconciliation`),
    },
  });
  if (!row) throw commerceNotFound();
  return reconciliationView(row, stream);
}

function boundLotExpiries(scope: Scope) {
  return Prisma.sql`
    FROM "InventoryChannelAllocationLine" line
    JOIN "InventoryStockTrace" trace ON (trace."workspaceId", trace."projectId", trace.id)
      = (line."workspaceId", line."projectId", line."traceId")
    JOIN "InventoryStockLot" lot ON (lot."workspaceId", lot."projectId", lot.id)
      = (trace."workspaceId", trace."projectId", trace."lotId")
    JOIN "Project" project ON (project."workspaceId", project.id) = (line."workspaceId", line."projectId")
    JOIN "InventoryChannelAllocation" allocation ON (allocation."workspaceId", allocation."projectId", allocation.id)
      = (line."workspaceId", line."projectId", line."allocationId")
    WHERE (line."workspaceId", line."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)
      AND line."expiryNotifiedAt" IS NULL AND line.quantity > line."releasedQuantity" AND lot."expiresOn" IS NOT NULL
  `;
}
const lotExpiry = Prisma.sql`((lot."expiresOn" + 1)::timestamp AT TIME ZONE project.timezone)`;

async function notifyStockExpiry(tx: DbTx, scope: Scope, at: Date) {
  const rows = await tx.$queryRaw<{ id: string; channelId: string; listingId: string }[]>`
    SELECT line.id, allocation."channelId", allocation."listingId" ${boundLotExpiries(scope)}
      AND ${lotExpiry} <= ${at} ORDER BY ${lotExpiry}, line.id LIMIT 100
  `;
  if (!rows.length) return false;
  await tx.inventoryChannelAllocationLine.updateMany({
    where: { ...commerceTenant(scope), id: { in: rows.map(row => row.id) } }, data: { expiryNotifiedAt: at },
  });
  const distinct = new Map(rows.map(row => [`${row.channelId}:${row.listingId}`, row]));
  for (const { channelId, listingId } of distinct.values())
    await tx.$executeRaw`SELECT commerce_touch_stock_listing(${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${channelId}::uuid, ${listingId}::uuid)`;
  return rows.length === 100;
}

const sweepInterval = 3_600_000;
export const commerceSyncRetention: PeriodicTask = {
  name: "commerce-sync-retention",
  retentionWhileDisabled: true,
  async nextDueAt(tx, scope) {
    const tenant = commerceTenant(scope);
    const [snapshot, cursor, change, lot] = await Promise.all([
      tx.commerceSyncSnapshot.findFirst({ where: tenant, orderBy: { expiresAt: "asc" }, select: { expiresAt: true } }),
      tx.commerceSyncCursor.findFirst({ where: tenant, orderBy: { expiresAt: "asc" }, select: { expiresAt: true } }),
      tx.commerceChannelChange.findFirst({ where: tenant, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      tx.$queryRaw<{ due: Date | null }[]>`SELECT min(${lotExpiry}) AS due ${boundLotExpiries(scope)}`,
    ]);
    const times = [snapshot?.expiresAt.getTime(), cursor?.expiresAt.getTime(), change && change.createdAt.getTime() + retention, lot[0]?.due?.getTime()]
      .filter((time): time is number => typeof time === "number");
    return times.length ? new Date(Math.min(...times)) : null;
  },
  async run(scope: Scope) {
    const now = new Date();
    const tenant = commerceTenant(scope);
    const pending = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const key = Prisma.sql`(${tenant.workspaceId}::uuid, ${tenant.projectId}::uuid)`;
      const limit = 128;
      const entryLimit = 2048;
      const entries = await tx.$executeRaw`
        WITH expired AS (
          SELECT id FROM "CommerceSyncSnapshot" WHERE ("workspaceId", "projectId") = ${key} AND "expiresAt" <= ${now}
          ORDER BY "expiresAt", id LIMIT ${limit}
        ), page AS (
          SELECT entry."snapshotId", entry."entryKey" FROM "CommerceSyncSnapshotEntry" entry
          JOIN expired ON expired.id = entry."snapshotId"
          WHERE (entry."workspaceId", entry."projectId") = ${key}
          ORDER BY entry."snapshotId", entry."entryKey" LIMIT ${entryLimit}
        )
        DELETE FROM "CommerceSyncSnapshotEntry" entry USING page
        WHERE (entry."workspaceId", entry."projectId") = ${key}
          AND (entry."snapshotId", entry."entryKey") = (page."snapshotId", page."entryKey")
      `;
      const snapshots = await tx.$executeRaw`
        DELETE FROM "CommerceSyncSnapshot" WHERE id IN (
          SELECT snapshot.id FROM "CommerceSyncSnapshot" snapshot
          WHERE (snapshot."workspaceId", snapshot."projectId") = ${key} AND snapshot."expiresAt" <= ${now}
            AND NOT EXISTS (SELECT 1 FROM "CommerceSyncSnapshotEntry" entry
              WHERE (entry."workspaceId", entry."projectId", entry."snapshotId")
                = (snapshot."workspaceId", snapshot."projectId", snapshot.id))
          ORDER BY snapshot."expiresAt", snapshot.id LIMIT ${limit}
        ) AND ("workspaceId", "projectId") = ${key}
      `;
      const cursors = await tx.$executeRaw`
        DELETE FROM "CommerceSyncCursor" WHERE id IN (
          SELECT id FROM "CommerceSyncCursor" WHERE ("workspaceId", "projectId") = ${key} AND "expiresAt" <= ${now}
          ORDER BY "expiresAt", id LIMIT ${limit}
        ) AND ("workspaceId", "projectId") = ${key}
      `;
      const cutoff = new Date(now.getTime() - retention);
      // A stream may only lose a prefix. Transactions can share timestamps or commit in a different order.
      const journal = await tx.$executeRaw`
        DELETE FROM "CommerceChannelChange" WHERE id IN (
          SELECT expired.id FROM "CommerceChannelChange" expired
          WHERE (expired."workspaceId", expired."projectId") = ${key} AND expired."createdAt" <= ${cutoff}
            AND NOT EXISTS (SELECT 1 FROM "CommerceChannelChange" earlier
              WHERE (earlier."workspaceId", earlier."projectId", earlier."channelId", earlier.stream) =
                (expired."workspaceId", expired."projectId", expired."channelId", expired.stream)
                AND earlier.revision < expired.revision AND earlier."createdAt" > ${cutoff})
          ORDER BY expired."channelId", expired.stream, expired.revision LIMIT ${limit}
        ) AND ("workspaceId", "projectId") = ${key}
      `;
      const stock = await notifyStockExpiry(tx, scope, now);
      return stock || entries === entryLimit || snapshots === limit || cursors === limit || journal === limit;
    });
    return { wakeAt: new Date(now.getTime() + (pending ? 1000 : sweepInterval)) };
  },
};
