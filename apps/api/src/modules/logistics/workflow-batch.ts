import { assertBoundShipmentChannel } from "./shipment-tariff.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  scoped,
  withSavepoint,
  type DbTx,
  type Prisma,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { dispatchManagedShipmentInput } from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import {
  shipmentWorkflowBatchAction,
  shipmentWorkflowBatchEntry,
  type ShipmentWorkflowBatch,
  type ShipmentWorkflowBatchAction,
  type ShipmentWorkflowBatchExecuteInput,
  type ShipmentWorkflowBatchPreview,
  type ShipmentWorkflowBatchPreviewInput,
} from "../../../../../packages/schemas/src/logistics-shipment-batch.ts";
import { fileRow, requireFiles } from "../../platform/files/files.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { requireProductOperationAllowed } from "../inventory/contract.ts";
import { WRITE } from "./permissions.ts";
import { previewShipmentOperation, shipment, shipmentLabel } from "./service.ts";
import { requireShipmentWorkflow } from "./workflow-access.ts";
import {
  bookWorkflowShipment,
  handoverWorkflowShipment,
  readWorkflowParcel,
  reconcileWorkflowBooking,
} from "./workflow-shipment.ts";

const storedEntrySchema = shipmentWorkflowBatchEntry.extend({
  trackingNumber: dispatchManagedShipmentInput.shape.trackingNumber,
  claim: z
    .strictObject({ token: z.uuid(), until: z.iso.datetime() })
    .optional(),
});
type StoredEntry = z.infer<typeof storedEntrySchema>;
type Selection = ShipmentWorkflowBatchPreviewInput["entries"][number];
type PreviewEntry = ShipmentWorkflowBatchPreview["entries"][number];
const storedEntries = z.array(storedEntrySchema);
const claimMs = 180_000;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const actor = (scope: Scope) => ({ ...tenant(scope), actorId: scope.userId });

function run<T>(scope: Scope, fn: (tx: DbTx) => Promise<T>) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireShipmentWorkflow(tx, scope);
    await tx.$executeRaw`SELECT set_config('app.user_id', ${scope.userId}, true)`;
    return fn(tx);
  });
}

async function getBatch(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.logisticsShipmentBatch.findFirst({
    where: { ...actor(scope), id },
  });
  if (!row) throw new DomainError("SHIPMENT_BATCH_NOT_FOUND", 404);
  return row;
}

function view(
  row: Awaited<ReturnType<typeof getBatch>>,
): ShipmentWorkflowBatch {
  return {
    id: row.id,
    action: shipmentWorkflowBatchAction.parse(row.action),
    entries: storedEntries
      .parse(row.entries)
      .map(
        ({ claim: _claim, trackingNumber: _trackingNumber, ...entry }) => entry,
      ),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isKnownFailure(error: unknown): error is DomainError {
  return (
    error instanceof DomainError && error.status < 500 && error.status !== 408
  );
}

async function parcel(tx: DbTx, scope: Scope, id: string) {
  return tx.financeShipment.findFirst({
    where: { ...tenant(scope), id, originShipmentId: null },
    select: {
      id: true,
      workflowVersion: true,
      cancellationState: true,
      bookingState: true,
      labelFileId: true,
    },
  });
}

async function assess(
  tx: DbTx,
  scope: Scope,
  action: ShipmentWorkflowBatchAction,
  { shipmentId, version, trackingNumber }: Selection,
): Promise<PreviewEntry> {
  const base = { shipmentId, version };
  const fail = (code: string): PreviewEntry => ({
    ...base,
    status: "failed",
    code,
  });
  const skip = (code: string): PreviewEntry => ({
    ...base,
    status: "skipped",
    code,
  });
  try {
    const row = await readWorkflowParcel(tx, scope, shipmentId);
    if (row.version !== version) return fail("SHIPMENT_VERSION_CONFLICT");
    if (row.cancellationState !== "active")
      return fail("SHIPMENT_CANCELLATION_ACTIVE");
    if (action === "print") {
      const label = await shipmentLabel(tx, scope, shipmentId);
      if (!label.labelFileId) return skip("SHIPMENT_LABEL_NOT_AVAILABLE");
      requireFiles();
      const file = await fileRow(tx, scope, label.labelFileId);
      if (file.moduleId !== "logistics" || file.mime !== "application/pdf") {
        return fail("SHIPPING_LABEL_FILE_INVALID");
      }
      return { ...base, status: "ready", labelFileId: file.id };
    }

    const method = row.method;
    if (!method) return skip("SHIPPING_METHOD_NOT_ASSIGNED");
    if (
      row.handedOverAt ||
      ["in_transit", "out_for_delivery", "delivered"].includes(row.status)
    ) {
      return skip("SHIPMENT_ALREADY_HANDED_OVER");
    }

    if (action === "book") {
      if (row.bookingState === "booked") return skip("SHIPMENT_ALREADY_BOOKED");
      if (["booking", "uncertain"].includes(row.bookingState)) {
        return fail("CARRIER_RECONCILIATION_REQUIRED");
      }
      if (
        method.environment === "test" &&
        (method.labelFormat !== "pdf" || !method.capabilities.pdfLabel)
      ) {
        return fail("SHIPPING_LABEL_FORMAT_UNSUPPORTED");
      }
      if (!row.canBook) return skip("SHIPMENT_AUTOMATIC_BOOKING_UNAVAILABLE");
    } else {
      if (!row.canHandover) return skip("SHIPMENT_HANDOVER_UNAVAILABLE");
      if (
        trackingNumber &&
        (!method.capabilities.tracking || method.type === "pickup")
      ) {
        return fail("SHIPPING_TRACKING_NOT_SUPPORTED");
      }
      if (
        trackingNumber &&
        row.bookingState === "booked" &&
        trackingNumber !== row.trackingNumber
      ) {
        return fail("SHIPMENT_BOOKING_DATA_LOCKED");
      }
      if (method.trackingRequired && !trackingNumber && !row.trackingNumber) {
        return fail("SHIPPING_TRACKING_REQUIRED");
      }
    }
    requireProductOperationAllowed(
      await previewShipmentOperation(
        tx,
        scope,
        shipmentId,
        action === "handover",
      ),
    );
    const channelRevision = await assertBoundShipmentChannel(tx, scope, await shipment(tx, scope, shipmentId));
    return { ...base, status: "ready", ...(channelRevision && { channelRevision }) };
  } catch (error) {
    if (isKnownFailure(error)) return fail(error.code);
    throw error;
  }
}

async function previewInTransaction(
  tx: DbTx,
  scope: Scope,
  input: ShipmentWorkflowBatchPreviewInput,
) {
  const entries: PreviewEntry[] = [];
  for (const selection of input.entries) {
    entries.push(await assess(tx, scope, input.action, selection));
  }
  return {
    action: input.action,
    entries,
    approvalHash: hash({
      actor: actor(scope),
      action: input.action,
      selection: input.entries,
      entries,
    }),
  };
}

export function previewShipmentWorkflowBatch(
  scope: Scope,
  input: ShipmentWorkflowBatchPreviewInput,
) {
  authorize(scope, WRITE);
  return run(scope, (tx) => previewInTransaction(tx, scope, input));
}

export async function executeShipmentWorkflowBatch(
  scope: Scope,
  input: ShipmentWorkflowBatchExecuteInput,
) {
  authorize(scope, WRITE);
  const { id, action, approvalHash } = input;
  const requestHash = hash(input);
  const existing = await run(scope, async (tx) => {
    const previous = await tx.logisticsShipmentBatch.findFirst({
      where: { ...actor(scope), id },
    });
    if (previous) {
      if (previous.requestHash !== requestHash)
        throw new DomainError("RETRY_CONFLICT", 409);
      return view(previous);
    }

    const preview = await previewInTransaction(tx, scope, input);
    if (preview.approvalHash !== approvalHash)
      throw new DomainError("SHIPMENT_BATCH_PREVIEW_CHANGED", 409);
    const entries = preview.entries.map((entry, index) => {
      const trackingNumber = input.entries[index]?.trackingNumber;
      return trackingNumber ? { ...entry, trackingNumber } : entry;
    });
    const created = await tx.logisticsShipmentBatch.createMany({
      data: { ...actor(scope), id, action, requestHash, entries },
      skipDuplicates: true,
    });
    if (!created.count) throw new DomainError("RETRY_CONFLICT", 409);
    return null;
  });
  return existing ?? processBatch(scope, id);
}

export async function readShipmentWorkflowBatch(scope: Scope, id: string) {
  return run(scope, async (tx) => view(await getBatch(tx, scope, id)));
}

function writeEntries(
  tx: DbTx,
  scope: Scope,
  id: string,
  entries: StoredEntry[],
) {
  return tx.logisticsShipmentBatch.updateMany({
    where: { ...actor(scope), id },
    data: { entries: entries as Prisma.InputJsonArray },
  });
}

function outcome(
  entry: StoredEntry,
  status: "succeeded" | "unknown" | "failed" | "skipped",
  details: { code?: string; labelFileId?: string } = {},
): StoredEntry {
  return {
    shipmentId: entry.shipmentId,
    version: entry.version,
    status,
    ...details,
  };
}

async function processLocalEntry(
  scope: Scope,
  id: string,
  action: "print" | "handover",
  index: number,
) {
  await run(scope, async (tx) => {
    const entries = storedEntries.parse(
      (await getBatch(tx, scope, id)).entries,
    );
    const entry = entries[index];
    if (entry?.status !== "ready") return;
    entries[index] = await withSavepoint(
      tx,
      async () => {
        const assessed = await assess(tx, scope, action, entry);
        if (assessed.status !== "ready")
          return outcome(entry, assessed.status, { code: assessed.code });
        if (action === "print") {
          if (assessed.labelFileId !== entry.labelFileId) {
            return outcome(entry, "failed", {
              code: "SHIPMENT_VERSION_CONFLICT",
            });
          }
          return outcome(entry, "succeeded", {
            labelFileId: assessed.labelFileId,
          });
        }
        if (assessed.channelRevision !== entry.channelRevision)
          return outcome(entry, "failed", { code: "SHIPPING_TARIFF_PREVIEW_CHANGED" });
        await handoverWorkflowShipment(tx, scope, entry.shipmentId, {
          expectedVersion: entry.version,
          confirmed: true,
          externalKey: `workflow-batch:${id}:${entry.shipmentId}`,
          ...(entry.trackingNumber && { trackingNumber: entry.trackingNumber }),
        });
        return outcome(entry, "succeeded");
      },
      (error) => {
        return outcome(entry, "failed", {
          code: isKnownFailure(error)
            ? error.code
            : "SHIPMENT_BATCH_ITEM_FAILED",
        });
      },
    );
    await writeEntries(tx, scope, id, entries);
  });
}

async function processBookingEntry(scope: Scope, id: string, index: number) {
  const claim = await run(scope, async (tx) => {
    const entries = storedEntries.parse(
      (await getBatch(tx, scope, id)).entries,
    );
    const entry = entries[index];
    const now = new Date();
    if (
      !entry ||
      !["ready", "unknown", "processing"].includes(entry.status) ||
      (entry.claim && new Date(entry.claim.until) > now)
    )
      return null;
    const token = randomUUID();
    entries[index] = {
      shipmentId: entry.shipmentId,
      version: entry.version,
      status: "processing",
      ...(entry.channelRevision && { channelRevision: entry.channelRevision }),
      claim: { token, until: new Date(now.getTime() + claimMs).toISOString() },
    };
    await writeEntries(tx, scope, id, entries);
    return { entry, token };
  });
  if (!claim) return;
  const { entry, token } = claim;
  let error: unknown;
  let confirmedAbsent = false;
  try {
    if (entry.status === "ready") {
      await bookWorkflowShipment(scope, entry.shipmentId, entry.version, async tx => {
        const revision = await assertBoundShipmentChannel(tx, scope, await shipment(tx, scope, entry.shipmentId));
        if (revision !== entry.channelRevision)
          throw new DomainError("SHIPPING_TARIFF_PREVIEW_CHANGED", 409);
      });
    } else {
      // A stale claim or an unresolved outcome may have reached the carrier.
      const reconciled = await reconcileWorkflowBooking(
        scope,
        entry.shipmentId,
      );
      confirmedAbsent = reconciled.bookingState === "pending";
    }
  } catch (caught) {
    error = caught;
  }

  await run(scope, async (tx) => {
    const entries = storedEntries.parse(
      (await getBatch(tx, scope, id)).entries,
    );
    if (entries[index]?.claim?.token !== token) return;
    const row = await parcel(tx, scope, entry.shipmentId);
    if (
      row?.bookingState === "booked" &&
      row.cancellationState === "active" &&
      row.labelFileId
    ) {
      entries[index] = outcome(entry, "succeeded", {
        labelFileId: row.labelFileId,
      });
    } else if (
      row &&
      ["booking", "uncertain"].includes(row.bookingState) &&
      row.cancellationState === "active"
    ) {
      entries[index] = outcome(entry, "unknown", {
        code: "CARRIER_RECONCILIATION_REQUIRED",
      });
    } else if (
      entry.status !== "ready" &&
      row?.bookingState === "pending" &&
      row.cancellationState === "active" &&
      (confirmedAbsent || row.workflowVersion === entry.version)
    ) {
      // Either no booking intent committed, or the owner reconciled a confirmed absence.
      // A new explicit preview and confirmation may book the current version.
      entries[index] = outcome(entry, "failed", {
        code: "SHIPMENT_BATCH_BOOKING_NOT_STARTED",
      });
    } else {
      entries[index] = outcome(entry, "failed", {
        code: isKnownFailure(error)
          ? error.code
          : "SHIPMENT_BATCH_BOOKING_FAILED",
      });
    }
    await writeEntries(tx, scope, id, entries);
  });
}

async function processBatch(scope: Scope, id: string) {
  const { action, entries } = await readShipmentWorkflowBatch(scope, id);
  for (const [index] of entries.entries()) {
    if (action === "book") await processBookingEntry(scope, id, index);
    else await processLocalEntry(scope, id, action, index);
  }
  return readShipmentWorkflowBatch(scope, id);
}

export function resumeShipmentWorkflowBatch(scope: Scope, id: string) {
  authorize(scope, WRITE);
  return processBatch(scope, id);
}
