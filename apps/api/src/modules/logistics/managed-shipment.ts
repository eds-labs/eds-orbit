import { publishParcelWorkflowEvent } from "./erp-events.ts";
import {
  authorizeActualShippingCost,
  visibleActualShippingCost,
} from "./shipping-cost-access.ts";
import { createHash } from "node:crypto";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  CreateManagedShipmentInput,
  DispatchManagedShipmentInput,
  ManagedShipmentView,
  ManagedTrackingEventInput,
} from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import { managedParcel } from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import { shippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import {
  fileRow,
  requireFiles,
  storeFileWithReference,
} from "../../platform/files/files.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  executableShippingMethods,
  scopedSnapshot,
} from "./shipping-method-options.ts";
import { recordShipmentTariff } from "./shipment-cost-estimate.ts";
import { acceptShipmentTariff } from "./shipment-tariff.ts";
import {
  appendTrackingEvent,
  assertShipmentActive,
  assertShipmentHandoff,
  createConfiguredShipment,
  shipment,
  shipmentPositions,
} from "./service.ts";
import {
  formatShippingTrackingUrl,
  resolveShippingMethodForShipment,
} from "./shipping-master.ts";
import {
  managedDispatched,
  managedPending,
  pickupCompleted,
  pickupPending,
} from "./shipment-modes.ts";
import { shipmentWorkflowEnabled } from "./workflow-access.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function readBinding(tx: DbTx, scope: Scope, shipmentId: string) {
  return tx.logisticsShipmentMethod.findFirst({
    where: { ...tenant(scope), shipmentId },
  });
}

export async function managedShippingOptions(tx: DbTx, scope: Scope) {
  const options = await executableShippingMethods(tx, scope);
  return { items: options.map((method) => scopedSnapshot(scope, method)) };
}

export async function managedShipmentView(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<ManagedShipmentView> {
  const row = await shipment(tx, scope, id);
  const binding = await readBinding(tx, scope, id);
  if (!binding) throw new DomainError("SHIPPING_METHOD_NOT_ASSIGNED", 404);
  const snapshot = shippingMethodSnapshot.parse(binding.snapshot);
  return {
    shipmentId: row.id,
    status: row.status,
    bookingState: row.bookingState,
    trackingNumber: row.trackingNumber,
    trackingUrl: row.trackingNumber
      ? formatShippingTrackingUrl(
          snapshot.trackingUrlTemplate,
          row.trackingNumber,
        )
      : null,
    labelFileId: row.labelFileId,
    dispatchedAt: binding.dispatchedAt?.toISOString() ?? null,
    actualCost: visibleActualShippingCost(scope, row),
    method: scopedSnapshot(scope, snapshot),
  };
}

export async function prepareManagedShipment(
  tx: DbTx,
  scope: Scope,
  raw: CreateManagedShipmentInput,
) {
  const input = {
    ...raw,
    lines: raw.lines.map((line) => ({
      ...line,
      lineId: line.lineId.toLowerCase(),
    })),
  };
  const creationKey = hash(input);
  const existing = await tx.financeShipment.findFirst({
    where: { ...tenant(scope), externalKey: input.externalKey },
    select: { id: true },
  });
  if (existing) {
    const binding = await readBinding(tx, scope, existing.id);
    if (binding?.creationKey !== creationKey)
      throw new DomainError("RETRY_CONFLICT", 409);
    return managedShipmentView(tx, scope, existing.id);
  }

  if (input.replacesShipmentId) {
    const predecessor = await shipment(tx, scope, input.replacesShipmentId);
    if (
      predecessor.originShipmentId ||
      predecessor.deliveryId !== input.deliveryId ||
      predecessor.cancellationState !== "cancelled" ||
      !(await readBinding(tx, scope, predecessor.id))
    ) {
      throw new DomainError("SHIPMENT_REPLACEMENT_NOT_ALLOWED", 409);
    }
    const replacement = await tx.financeShipment.findFirst({
      where: {
        ...tenant(scope),
        workflowReplacesId: predecessor.id,
        cancellationState: { not: "cancelled" },
      },
      select: { id: true },
    });
    if (replacement) throw new DomainError("SHIPMENT_REPLACEMENT_EXISTS", 409);
  }

  const method = await resolveShippingMethodForShipment(
    tx,
    scope,
    input.methodId,
    input.methodVersion,
  );
  const pickup = method.type === "pickup";
  if (input.parcel.weightGrams === null && (
    method.weightRequired || method.environment !== "manual" || method.labelFormat !== "pdf" ||
    method.defaultPackagingId || method.insuranceText
  )) throw new DomainError("SHIPPING_WEIGHT_REQUIRED", 409);
  if (pickup && input.parcel.transport)
    throw new DomainError("SHIPMENT_PICKUP_TRANSPORT_INVALID", 409);
  const acceptedTariff = await acceptShipmentTariff(tx, scope, input, method);
  const row = await createConfiguredShipment(
    tx,
    scope,
    {
      externalKey: input.externalKey,
      deliveryId: input.deliveryId,
      carrier: method.carrierCode?.toLowerCase() ?? (pickup ? "" : "manual"),
      service: method.productCode ?? method.type,
      parcel: { ...input.parcel, sender: method.sender },
      lines: input.lines,
    },
    {
      bookingState: pickup
        ? pickupPending
        : method.environment === "test"
          ? "pending"
          : managedPending,
      creationKey,
      replacesShipmentId: input.replacesShipmentId,
    },
  );
  await tx.logisticsShipmentMethod.create({
    data: {
      ...ids(scope),
      shipmentId: row.id,
      methodId: method.methodId,
      creationKey,
      snapshot: json(method),
    },
  });
  await recordShipmentTariff(tx, scope, row, acceptedTariff, input.lines);
  await audit(tx, scope, "logistics.shipment.method_selected", row.id, {
    methodId: method.methodId,
    methodVersion: method.methodVersion,
    accountId: method.accountId,
    accountVersion: method.accountVersion,
    ...(input.replacesShipmentId && {
      replacesShipmentId: input.replacesShipmentId,
    }),
  });
  return managedShipmentView(tx, scope, row.id);
}

export async function assertManagedLabelUploadAllowed(
  tx: DbTx,
  scope: Scope,
  id: string,
  expectedVersion?: number,
) {
  const row = await shipment(tx, scope, id);
  assertShipmentActive(row);
  const binding = await readBinding(tx, scope, id);
  if (
    !binding ||
    row.bookingState !== managedPending ||
    row.status !== "pending" ||
    shippingMethodSnapshot.parse(binding.snapshot).labelFormat !== "pdf"
  ) {
    throw new DomainError("SHIPPING_LABEL_FORMAT_UNSUPPORTED", 409);
  }
  // An existing artifact can still be replayed once the input bytes are known.
  if (
    !row.labelFileId &&
    expectedVersion !== undefined &&
    row.workflowVersion !== expectedVersion
  )
    throw new DomainError("SHIPMENT_VERSION_CONFLICT", 409);
  return row;
}

class LabelAlreadyStored extends Error {
  constructor(readonly fileId: string) {
    super("Label already stored");
  }
}

export async function stageManagedShipmentLabel(
  scope: Scope,
  id: string,
  bytes: Uint8Array,
  workflow?: {
    expectedVersion: number;
    validate: (tx: DbTx) => Promise<void>;
  },
) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const check = async (tx: DbTx) => {
    await workflow?.validate(tx);
    const row = await assertManagedLabelUploadAllowed(
      tx,
      scope,
      id,
      workflow?.expectedVersion,
    );
    if (row.labelFileId) {
      const current = await fileRow(tx, scope, row.labelFileId);
      if (current.sha256 === sha256) throw new LabelAlreadyStored(current.id);
      if (workflow || shipmentWorkflowEnabled())
        throw new DomainError("SHIPMENT_LABEL_ALREADY_STORED", 409);
    }
  };
  try {
    await scoped(scope.workspaceId, scope.projectId, check);
    return await storeFileWithReference(
      scope,
      {
        moduleId: "logistics",
        mime: "application/pdf",
        name: `shipment-${id}.pdf`,
        bytes,
      },
      async (tx, file) => {
        await check(tx);
        await tx.financeShipment.update({
          where: { id },
          data: { labelFileId: file.id, workflowVersion: { increment: 1 } },
        });
        await audit(tx, scope, "logistics.shipment.label_staged", id, {
          fileId: file.id,
        });
        return { id: file.id };
      },
    );
  } catch (error) {
    if (error instanceof LabelAlreadyStored) return { id: error.fileId };
    throw error;
  }
}

export async function revalidateManagedShipmentTariff(
  tx: DbTx,
  scope: Scope,
  row: Awaited<ReturnType<typeof shipment>>,
  method: ReturnType<typeof shippingMethodSnapshot.parse>,
) {
  const { sender: _sender, ...parcel } = managedParcel.parse(row.parcel);
  if (parcel.weightGrams === null) {
    const current = await resolveShippingMethodForShipment(tx, scope, method.methodId, method.methodVersion);
    if (hash(current) !== hash(method))
      throw new DomainError("SHIPPING_METHOD_VERSION_CONFLICT", 409);
  }
  return acceptShipmentTariff(
    tx,
    scope,
    {
      externalKey: row.externalKey,
      deliveryId: row.deliveryId,
      methodId: method.methodId,
      methodVersion: method.methodVersion,
      parcel,
      lines: shipmentPositions.parse(row.lines),
    },
    method,
    row.id,
  );
}

async function validateDispatchLabel(tx: DbTx, scope: Scope, fileId: string) {
  requireFiles();
  const file = await fileRow(tx, scope, fileId);
  if (file.moduleId !== "logistics" || file.mime !== "application/pdf") {
    throw new DomainError("SHIPPING_LABEL_FILE_INVALID", 409);
  }
}

export async function dispatchManagedShipment(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: DispatchManagedShipmentInput,
  expectedVersion?: number,
) {
  authorizeActualShippingCost(scope, input);
  if (input.actualCostBasis && !input.actualCost)
    throw new DomainError("SHIPPING_ACTUAL_COST_REQUIRED", 422);
  const row = await shipment(tx, scope, id);
  const binding = await readBinding(tx, scope, id);
  if (!binding) throw new DomainError("SHIPPING_METHOD_NOT_ASSIGNED", 404);
  assertShipmentActive(row);
  const dispatchKey = hash(input);
  if (binding.dispatchKey) {
    if (binding.dispatchKey !== dispatchKey)
      throw new DomainError("RETRY_CONFLICT", 409);
    return managedShipmentView(tx, scope, id);
  }

  if (expectedVersion !== undefined && expectedVersion !== row.workflowVersion)
    throw new DomainError("SHIPMENT_VERSION_CONFLICT", 409);
  const snapshot = shippingMethodSnapshot.parse(binding.snapshot);
  const pickup = snapshot.type === "pickup";
  const automatic =
    expectedVersion !== undefined &&
    snapshot.environment === "test" &&
    row.bookingState === "booked" &&
    row.status === "label_created" &&
    Boolean(row.bookingId && row.labelFileId);
  if (
    !automatic &&
    (row.bookingState !== (pickup ? pickupPending : managedPending) ||
      row.status !== "pending")
  ) {
    throw new DomainError("SHIPPING_MANUAL_DISPATCH_UNAVAILABLE", 409);
  }
  if (pickup && (input.trackingNumber || input.labelFileId || input.actualCost))
    throw new DomainError("SHIPPING_PICKUP_CARRIER_DATA_INVALID", 409);
  if (
    automatic &&
    (input.actualCost ||
      (input.trackingNumber && input.trackingNumber !== row.trackingNumber))
  )
    throw new DomainError("SHIPMENT_BOOKING_DATA_LOCKED", 409);
  const trackingNumber = input.trackingNumber ?? row.trackingNumber;
  if (snapshot.trackingRequired && !trackingNumber)
    throw new DomainError("SHIPPING_TRACKING_REQUIRED", 409);
  if (input.trackingNumber && !snapshot.capabilities.tracking)
    throw new DomainError("SHIPPING_TRACKING_NOT_SUPPORTED", 409);
  if (input.labelFileId && input.labelFileId !== row.labelFileId) {
    throw new DomainError("SHIPPING_LABEL_FILE_INVALID", 409);
  }
  if (row.labelFileId) {
    if (snapshot.labelFormat !== "pdf")
      throw new DomainError("SHIPPING_LABEL_FORMAT_UNSUPPORTED", 409);
    await validateDispatchLabel(tx, scope, row.labelFileId);
  }
  const packaging = await tx.logisticsShipmentPackaging.findFirst({
    where: { ...tenant(scope), shipmentId: id },
    select: { confirmedAt: true, returnedAt: true },
  });
  if (packaging && (!packaging.confirmedAt || packaging.returnedAt)) {
    throw new DomainError("SHIPPING_PACKAGING_CONFIRMATION_REQUIRED", 409);
  }
  if (expectedVersion !== undefined || !snapshot.weightRequired) {
    await revalidateManagedShipmentTariff(tx, scope, row, snapshot);
  }
  await assertShipmentHandoff(tx, scope, row, true);

  const dispatchedAt = new Date();
  const completed = await tx.financeShipment.update({
    where: { id },
    data: {
      ...(automatic
        ? {}
        : {
            bookingState: pickup ? pickupCompleted : managedDispatched,
            trackingNumber,
            costMinor: input.actualCost?.minorAmount ?? null,
            currency: input.actualCost?.currency ?? null,
            costBasis: input.actualCostBasis ?? null,
          }),
      handedOverAt: dispatchedAt,
    },
  });
  await appendTrackingEvent(
    tx,
    scope,
    completed,
    {
      state: pickup ? "delivered" : "in_transit",
      externalKey: `managed:handoff:${id}`,
    },
    dispatchedAt,
  );
  await tx.logisticsShipmentMethod.update({
    where: { id: binding.id },
    data: { dispatchedAt, dispatchKey },
  });
  if (!pickup) await publishParcelWorkflowEvent(tx, scope, "shipment_confirmed", completed);
  await audit(
    tx,
    scope,
    pickup
      ? "logistics.shipment.collected"
      : automatic
        ? "logistics.shipment.handover_confirmed"
        : "logistics.shipment.dispatched_externally",
    id,
    {
      methodId: snapshot.methodId,
      hasTracking: Boolean(trackingNumber),
      hasLabel: Boolean(row.labelFileId),
      actualCostRecorded: input.actualCost !== undefined,
    },
  );
  return managedShipmentView(tx, scope, id);
}

async function returnHandoffTime(
  tx: DbTx,
  scope: Scope,
  row: Awaited<ReturnType<typeof shipment>>,
) {
  if (!row.originShipmentId) return null;
  const request = await tx.financeReturnCase.findFirst({
    where: {
      ...tenant(scope),
      shipmentId: row.id,
      originShipmentId: row.originShipmentId,
      companyId: row.companyId,
    },
    select: { id: true },
  });
  if (!request) return null;
  const event = await tx.financeTrackingEvent.findFirst({
    where: {
      ...tenant(scope),
      shipmentId: row.id,
      externalKey: { startsWith: "return-handoff:" },
      state: "in_transit",
      notified: true,
    },
    orderBy: { occurredAt: "asc" },
    select: { occurredAt: true },
  });
  return event?.occurredAt ?? null;
}

/** Record an observed event on the tracking identity confirmed at dispatch. */
export async function recordManagedTracking(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: ManagedTrackingEventInput,
) {
  const row = await shipment(tx, scope, id);
  assertShipmentActive(row);
  if (row.bookingState !== managedDispatched) {
    throw new DomainError("SHIPPING_MANUAL_TRACKING_UNAVAILABLE", 409);
  }
  const binding = await readBinding(tx, scope, id);
  const handedOffAt =
    binding?.dispatchedAt ?? (await returnHandoffTime(tx, scope, row));
  if (!handedOffAt) {
    throw new DomainError("SHIPPING_MANUAL_TRACKING_UNAVAILABLE", 409);
  }
  const permitsTracking = binding
    ? shippingMethodSnapshot.parse(binding.snapshot).capabilities.tracking
    : Boolean(row.originShipmentId);
  if (!permitsTracking || !row.trackingNumber) {
    throw new DomainError("SHIPPING_TRACKING_NOT_SUPPORTED", 409);
  }
  if (row.trackingNumber !== input.trackingNumber) {
    throw new DomainError("SHIPPING_TRACKING_NUMBER_MISMATCH", 409);
  }
  const occurredAt = new Date(input.occurredAt);
  if (occurredAt < handedOffAt) {
    throw new DomainError("SHIPPING_TRACKING_BEFORE_DISPATCH", 409);
  }
  const event = await appendTrackingEvent(tx, scope, row, input, occurredAt);
  const { externalKey, state, notified } = event;
  return {
    id: event.id,
    shipmentId: event.shipmentId,
    externalKey,
    state,
    notified,
    occurredAt: event.occurredAt.toISOString(),
  };
}
