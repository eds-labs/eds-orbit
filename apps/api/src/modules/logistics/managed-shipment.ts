import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  CreateManagedShipmentInput,
  DispatchManagedShipmentInput,
  ManagedShipmentView,
} from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import {
  shippingMethodSnapshot,
  type ShippingMethodSnapshot,
} from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import {
  fileRow,
  requireFiles,
  storeFileWithReference,
} from "../../platform/files/files.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { SETTINGS } from "./permissions.ts";
import {
  appendTrackingEvent,
  assertShipmentHandoff,
  createConfiguredShipment,
  shipment,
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

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function readBinding(tx: DbTx, scope: Scope, shipmentId: string) {
  return tx.logisticsShipmentMethod.findFirst({
    where: { ...tenant(scope), shipmentId },
  });
}

function scopedSnapshot(scope: Scope, snapshot: ShippingMethodSnapshot) {
  return can(scope, SETTINGS)
    ? snapshot
    : { ...snapshot, baseAmount: null, baseCurrency: null };
}

export async function managedShippingOptions(tx: DbTx, scope: Scope) {
  const versions = await tx.logisticsShippingMethod.findMany({
    where: { ...tenant(scope), active: true },
    orderBy: { code: "asc" },
    select: { id: true, version: true },
  });
  const items = [];
  for (const { id, version } of versions) {
    try {
      const snapshot = await resolveShippingMethodForShipment(
        tx,
        scope,
        id,
        version,
      );
      items.push(scopedSnapshot(scope, snapshot));
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        ![
          "SHIPPING_METHOD_UNAVAILABLE",
          "SHIPPING_METHOD_CONFIGURATION_INVALID",
          "SHIPPING_PROVIDER_APPROVAL_REQUIRED",
          "SHIPPING_TEST_ACCOUNT_DISABLED",
        ].includes(error.code)
      )
        throw error;
    }
  }
  return { items };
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

  const method = await resolveShippingMethodForShipment(
    tx,
    scope,
    input.methodId,
    input.methodVersion,
  );
  const pickup = method.type === "pickup";
  if (pickup && input.parcel.transport)
    throw new DomainError("SHIPMENT_PICKUP_TRANSPORT_INVALID", 409);
  const row = await createConfiguredShipment(
    tx,
    scope,
    {
      externalKey: input.externalKey,
      deliveryId: input.deliveryId,
      carrier: method.carrierCode?.toLowerCase() ?? "",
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
  await audit(tx, scope, "logistics.shipment.method_selected", row.id, {
    methodId: method.methodId,
    methodVersion: method.methodVersion,
    accountId: method.accountId,
    accountVersion: method.accountVersion,
  });
  return managedShipmentView(tx, scope, row.id);
}

export async function assertManagedLabelUploadAllowed(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  const row = await shipment(tx, scope, id);
  const binding = await readBinding(tx, scope, id);
  if (
    !binding ||
    row.bookingState !== managedPending ||
    row.status !== "pending" ||
    shippingMethodSnapshot.parse(binding.snapshot).labelFormat !== "pdf"
  ) {
    throw new DomainError("SHIPPING_LABEL_FORMAT_UNSUPPORTED", 409);
  }
}

export function stageManagedShipmentLabel(
  scope: Scope,
  id: string,
  bytes: Uint8Array,
) {
  return storeFileWithReference(
    scope,
    {
      moduleId: "logistics",
      mime: "application/pdf",
      name: `shipment-${id}.pdf`,
      bytes,
    },
    async (tx, file) => {
      await assertManagedLabelUploadAllowed(tx, scope, id);
      await tx.financeShipment.update({
        where: { id },
        data: { labelFileId: file.id },
      });
      await audit(tx, scope, "logistics.shipment.label_staged", id, {
        fileId: file.id,
      });
      return { id: file.id };
    },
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
) {
  const row = await shipment(tx, scope, id);
  const binding = await readBinding(tx, scope, id);
  if (!binding) throw new DomainError("SHIPPING_METHOD_NOT_ASSIGNED", 404);
  const dispatchKey = hash(input);
  if (binding.dispatchKey) {
    if (binding.dispatchKey !== dispatchKey)
      throw new DomainError("RETRY_CONFLICT", 409);
    return managedShipmentView(tx, scope, id);
  }

  const snapshot = shippingMethodSnapshot.parse(binding.snapshot);
  const pickup = snapshot.type === "pickup";
  if (
    row.bookingState !== (pickup ? pickupPending : managedPending) ||
    row.status !== "pending"
  ) {
    throw new DomainError("SHIPPING_MANUAL_DISPATCH_UNAVAILABLE", 409);
  }
  if (pickup && (input.trackingNumber || input.labelFileId))
    throw new DomainError("SHIPPING_PICKUP_CARRIER_DATA_INVALID", 409);
  if (snapshot.trackingRequired && !input.trackingNumber)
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
  await assertShipmentHandoff(tx, scope, row, true);

  const dispatchedAt = new Date();
  const completed = await tx.financeShipment.update({
    where: { id },
    data: {
      bookingState: pickup ? pickupCompleted : managedDispatched,
      trackingNumber: input.trackingNumber ?? null,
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
  await audit(
    tx,
    scope,
    pickup
      ? "logistics.shipment.collected"
      : "logistics.shipment.dispatched_externally",
    id,
    {
      methodId: snapshot.methodId,
      hasTracking: Boolean(input.trackingNumber),
      hasLabel: Boolean(row.labelFileId),
    },
  );
  return managedShipmentView(tx, scope, id);
}
