import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDeliveryBatchEntryView,
  type SalesDeliveryBatch,
  type SalesDeliveryBatchEntry,
  type SalesDeliveryBatchPreview,
  type SalesDeliveryBatchSummary,
} from "../../../../../packages/schemas/src/sales-delivery-batch.ts";
import { DomainError } from "../../shared.ts";
import {
  bookDelivery,
  previewDelivery,
  readDeliveryAssistant,
} from "./delivery-assistant.ts";

type BatchRow = Awaited<
  ReturnType<DbTx["financeDeliveryBatch"]["findFirstOrThrow"]>
>;
type Attempt = { approvalHash: string; attemptId: string };
// The public attempt token never identifies a booking in the standalone assistant.
const storedEntrySchema = salesDeliveryBatchEntryView.extend({
  postingKey: z.uuid().optional(),
});
type StoredEntry = z.output<typeof storedEntrySchema>;
type StoredBatch = Omit<SalesDeliveryBatch, "entries"> & {
  entries: StoredEntry[];
};

const scope = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
  actorId: s.userId,
});

const knownFailure = (error: unknown): error is DomainError =>
  error instanceof DomainError && error.status >= 400 && error.status < 500;

function canSkip(code: string) {
  return [
    "NOT_FOUND",
    "SALES_ORDER_DRAFT_NOT_RELEASED",
    "ORDER_DIRECT_FULFILLMENT",
    "DELIVERY_ORDER_CLOSED",
  ].includes(code);
}

function previewInput(preview: SalesDeliveryBatchPreview) {
  return {
    deliveredOn: preview.deliveredOn,
    ...(preview.destination && { destination: preview.destination }),
    lines: preview.lines.map(({ lineId, quantity }) => ({ lineId, quantity })),
  };
}

async function prepareEntry(
  tx: DbTx,
  s: Scope,
  orderId: string,
  previous?: StoredEntry,
): Promise<StoredEntry> {
  const identity = await tx.financeSaleOrder.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id: orderId },
    select: { externalKey: true },
  });
  const base = {
    orderId,
    ...(identity && { reference: identity.externalKey }),
  };
  if (!identity) return { ...base, status: "skipped", code: "NOT_FOUND" };

  function unavailable(code: string): StoredEntry {
    if (previous) return { ...previous, code };
    if (code === "DELIVERY_BATCH_NOT_BOOKABLE" || canSkip(code))
      return { ...base, status: "skipped", code };
    return { ...base, status: "failed", code, attemptId: randomUUID() };
  }

  try {
    const overview = await readDeliveryAssistant(tx, s, orderId);
    const lines = overview.lines
      .filter(({ recommended }) => compareSalesQuantities(recommended, 0) > 0)
      .map(({ lineId, recommended }) => ({ lineId, quantity: recommended }));
    if (!lines.length) {
      return unavailable(
        overview.lines.some(
          ({ physical, available }) => physical && available === null,
        )
          ? "DELIVERY_BATCH_INVENTORY_UNAVAILABLE"
          : "DELIVERY_BATCH_NOT_BOOKABLE",
      );
    }
    const preview = await previewDelivery(tx, s, orderId, {
      deliveredOn: overview.deliveredOn,
      ...(overview.destination && { destination: overview.destination }),
      lines,
    });
    return {
      ...base,
      status: "ready",
      preview: {
        orderId: preview.orderId,
        orderReference: preview.orderReference,
        deliveredOn: preview.deliveredOn,
        destination: preview.destination,
        approvalHash: preview.approvalHash,
        lines: preview.lines.map(
          ({ lineId, description, unit, quantity, remaining }) => ({
            lineId,
            description,
            ...(unit && { unit }),
            quantity,
            remaining,
          }),
        ),
      },
      attemptId: randomUUID(),
      postingKey: randomUUID(),
      ...(previous && { retry: true }),
    };
  } catch (error) {
    if (!knownFailure(error)) throw error;
    return unavailable(error.code);
  }
}

function readStoredView(row: BatchRow): StoredBatch {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    entries: storedEntrySchema.array().parse(row.entries),
  };
}

function publicView(batch: StoredBatch): SalesDeliveryBatch {
  return {
    ...batch,
    entries: batch.entries.map(
      ({ postingKey: _postingKey, ...entry }) => entry,
    ),
  };
}

function storedEntries(entries: StoredEntry[]): Prisma.InputJsonValue {
  // Prisma JSON has no undefined value. The schema preserves optional fields.
  return storedEntrySchema.array().parse(entries) as Prisma.InputJsonValue;
}

async function findBatch(tx: DbTx, s: Scope, id: string) {
  return tx.financeDeliveryBatch.findFirst({ where: { ...scope(s), id } });
}

async function readStoredBatch(tx: DbTx, s: Scope, id: string) {
  const found = await findBatch(tx, s, id);
  if (!found) throw new DomainError("NOT_FOUND", 404);
  return readStoredView(found);
}

export async function readDeliveryBatch(tx: DbTx, s: Scope, id: string) {
  return publicView(await readStoredBatch(tx, s, id));
}

export async function listDeliveryBatches(
  tx: DbTx,
  s: Scope,
): Promise<{ items: SalesDeliveryBatchSummary[] }> {
  const rows = await tx.financeDeliveryBatch.findMany({
    where: scope(s),
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 20,
  });
  return {
    items: rows.map((row) => {
      const { entries, ...batch } = readStoredView(row);
      const counts = {
        ready: 0,
        succeeded: 0,
        skipped: 0,
        failed: 0,
        unknown: 0,
      };
      for (const { status } of entries) counts[status]++;
      return { ...batch, counts };
    }),
  };
}

export async function createDeliveryBatch(
  tx: DbTx,
  s: Scope,
  { id, orderIds }: { id: string; orderIds: string[] },
) {
  const found = await findBatch(tx, s, id);
  if (found) {
    const batch = publicView(readStoredView(found));
    if (
      batch.entries.length !== orderIds.length ||
      batch.entries.some(({ orderId }, i) => orderId !== orderIds[i])
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    return batch;
  }
  const entries = [];
  for (const orderId of orderIds)
    entries.push(await prepareEntry(tx, s, orderId));
  return publicView(
    readStoredView(
      await tx.financeDeliveryBatch.create({
        data: { ...scope(s), id, entries: storedEntries(entries) },
      }),
    ),
  );
}

function entryFor(batch: StoredBatch, orderId: string) {
  const entry = batch.entries.find((row) => row.orderId === orderId);
  if (!entry) throw new DomainError("NOT_FOUND", 404);
  return entry;
}

function matches(entry: SalesDeliveryBatchEntry, attempt: Attempt) {
  return (
    entry.attemptId === attempt.attemptId &&
    entry.preview?.approvalHash === attempt.approvalHash
  );
}

function requireAttempt(entry: SalesDeliveryBatchEntry, attempt: Attempt) {
  if (!matches(entry, attempt))
    throw new DomainError("DELIVERY_BATCH_ATTEMPT_CONFLICT", 409);
}

async function updateEntry(
  tx: DbTx,
  s: Scope,
  batch: StoredBatch,
  next: StoredEntry,
) {
  const row = await tx.financeDeliveryBatch.update({
    where: {
      projectId_actorId_id: {
        projectId: s.projectId,
        actorId: s.userId,
        id: batch.id,
      },
      workspaceId: s.workspaceId,
    },
    data: {
      entries: storedEntries(
        batch.entries.map((entry) =>
          entry.orderId === next.orderId ? next : entry,
        ),
      ),
    },
  });
  return publicView(readStoredView(row));
}

/** Persist the attempt independently of the delivery transaction. A lost
 * response or a crashed caller can be reconciled against this receipt. */
export async function claimDeliveryBatchEntry(
  tx: DbTx,
  s: Scope,
  id: string,
  orderId: string,
  attempt: Attempt,
) {
  const batch = await readStoredBatch(tx, s, id);
  const entry = entryFor(batch, orderId);
  requireAttempt(entry, attempt);
  return entry.status !== "ready"
    ? { claimed: false, batch: publicView(batch) }
    : {
        claimed: true,
        batch: await updateEntry(tx, s, batch, { ...entry, status: "unknown" }),
      };
}

/** The approved delivery and its succeeded receipt commit in one transaction
 * under the project lock. A completed/fenced attempt cannot execute again. */
export async function postDeliveryBatchEntry(
  tx: DbTx,
  s: Scope,
  id: string,
  orderId: string,
  attempt: Attempt,
) {
  const batch = await readStoredBatch(tx, s, id);
  const entry = entryFor(batch, orderId);
  if (entry.status !== "unknown" || !entry.preview || !matches(entry, attempt))
    return publicView(batch);
  if (!entry.postingKey) throw new Error("Missing delivery posting key");
  const delivery = await bookDelivery(tx, s, orderId, {
    ...previewInput(entry.preview),
    externalKey: entry.postingKey,
    approvalHash: attempt.approvalHash,
    confirmed: true,
  });
  return updateEntry(tx, s, batch, { ...entry, status: "succeeded", delivery });
}

export async function recordDeliveryBatchFailure(
  tx: DbTx,
  s: Scope,
  id: string,
  orderId: string,
  attempt: Attempt,
  code: string,
) {
  const batch = await readStoredBatch(tx, s, id);
  const entry = entryFor(batch, orderId);
  if (entry.status !== "unknown" || !matches(entry, attempt))
    return publicView(batch);
  return updateEntry(tx, s, batch, { ...entry, status: "failed", code });
}

export async function reconcileDeliveryBatchEntry(
  tx: DbTx,
  s: Scope,
  id: string,
  orderId: string,
  attempt: Attempt,
) {
  const batch = await readStoredBatch(tx, s, id);
  const entry = entryFor(batch, orderId);
  requireAttempt(entry, attempt);
  if (entry.status !== "unknown" && entry.status !== "ready")
    return publicView(batch);

  // If a concurrent booking held the project lock, its success is already
  // visible here. Otherwise this failure fences a late request on this token.
  return updateEntry(tx, s, batch, {
    ...entry,
    status: "failed",
    code: "DELIVERY_BATCH_NOT_POSTED",
  });
}

export async function retryDeliveryBatchEntry(
  tx: DbTx,
  s: Scope,
  id: string,
  orderId: string,
  attemptId: string,
) {
  const batch = await readStoredBatch(tx, s, id);
  const entry = entryFor(batch, orderId);
  if (entry.status !== "failed" || entry.attemptId !== attemptId)
    throw new DomainError("DELIVERY_BATCH_ATTEMPT_CONFLICT", 409);
  return updateEntry(tx, s, batch, await prepareEntry(tx, s, orderId, entry));
}
