import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids, json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  parcelInput,
  shippingAddress,
} from "../../../../../packages/schemas/src/customer-shipping.ts";
import { salesShippingMethod } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import {
  shipmentWorkflowParcel,
  type ShipmentWorkflowCancelInput,
  type ShipmentWorkflowDelivery,
  type ShipmentWorkflowEditInput,
  type ShipmentWorkflowHandoverInput,
  type ShipmentWorkflowParcel,
} from "../../../../../packages/schemas/src/logistics-shipment-workflow.ts";
import {
  shippingMethodSnapshot,
  type ShippingMethodSnapshot,
} from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { fulfilmentReference } from "../sales/contract.ts";
import { shippingCarrier, type CarrierVoidRequest } from "./carrier.ts";
import {
  dispatchManagedShipment,
  revalidateManagedShipmentTariff,
} from "./managed-shipment.ts";
import { parcelLinesForDelivery } from "./parcel-lines.ts";
import { WRITE } from "./permissions.ts";
import {
  SUPPLIER_DISPATCHED,
  bookShipment,
  reconcileShipment,
  shipment,
  shipmentPositions,
} from "./service.ts";
import { managedPending, pickupPending } from "./shipment-modes.ts";
import { acceptShipmentTariff } from "./shipment-tariff.ts";
import { formatShippingTrackingUrl } from "./shipping-master.ts";
import { scopedSnapshot } from "./shipping-method-options.ts";
import { requireShipmentWorkflow } from "./workflow-access.ts";

const MAX_DELIVERY_PARCELS = 1000;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
type Shipment = Awaited<ReturnType<typeof shipment>>;
type Packaging = { confirmedAt: Date | null; returnedAt: Date | null };
const cancellationRecord = z.object({
  requestId: z.uuid(),
  requestHash: z.string(),
  reason: z.string(),
  requestedAt: z.iso.datetime(),
  externalConfirmation: z.string().optional(),
  confirmedAt: z.iso.datetime().optional(),
});

async function requireWorkflowWrite(tx: DbTx, scope: Scope) {
  await requireShipmentWorkflow(tx, scope);
  authorize(scope, WRITE);
}

function outboundOnly(row: Shipment) {
  if (row.originShipmentId || row.bookingState === SUPPLIER_DISPATCHED)
    throw new DomainError("NOT_FOUND", 404);
}

async function bindings(tx: DbTx, scope: Scope, shipmentIds: string[]) {
  const where = { ...tenant(scope), shipmentId: { in: shipmentIds } };
  const [methods, packages] = await Promise.all([
    tx.logisticsShipmentMethod.findMany({
      where,
      select: { shipmentId: true, snapshot: true, dispatchedAt: true },
    }),
    tx.logisticsShipmentPackaging.findMany({
      where,
      select: { shipmentId: true, confirmedAt: true, returnedAt: true },
    }),
  ]);
  return {
    methods: new Map(methods.map((binding) => [binding.shipmentId, binding])),
    packages: new Map(
      packages.map((selection) => [selection.shipmentId, selection]),
    ),
  };
}

function draft(row: Shipment) {
  return (
    row.status === "pending" &&
    [managedPending, pickupPending, "pending"].includes(row.bookingState) &&
    !row.bookingId &&
    !row.leaseToken
  );
}

function bookedLabel(row: Shipment, method: ShippingMethodSnapshot | null) {
  return (
    row.bookingState === "booked" &&
    row.status === "label_created" &&
    method?.environment === "test" &&
    Boolean(row.bookingId && row.labelFileId)
  );
}

function capabilities(
  row: Shipment,
  method: ShippingMethodSnapshot | null,
  packaging: Packaging | undefined,
  dispatchedAt: Date | null,
) {
  const available =
    Boolean(method) &&
    row.cancellationState === "active" &&
    !row.handedOverAt &&
    !dispatchedAt;
  const editable = available && draft(row) && !row.labelFileId;
  const carrier =
    method?.environment === "test" &&
    method.carrierCode?.toLowerCase() === row.carrier
      ? shippingCarrier(row.carrier)
      : null;
  const automatic = available && bookedLabel(row, method);
  return {
    canEdit: editable && !packaging,
    canCancel:
      available &&
      (draft(row) ||
        (automatic && Boolean(carrier?.void && carrier?.lookupVoid))),
    canBook:
      editable &&
      row.bookingState === "pending" &&
      method?.labelFormat === "pdf" &&
      method.capabilities.pdfLabel &&
      Boolean(carrier?.idempotentBooking) &&
      !packaging?.returnedAt,
    canHandover:
      available &&
      (automatic ||
        (draft(row) &&
          [managedPending, pickupPending].includes(row.bookingState))) &&
      (!packaging || Boolean(packaging.confirmedAt && !packaging.returnedAt)),
  };
}

function storedCancellation(row: Shipment) {
  const result = cancellationRecord.safeParse(row.cancellation);
  return result.success ? result.data : null;
}

function parcelView(
  scope: Scope,
  row: Shipment,
  bound: Awaited<ReturnType<typeof bindings>>,
): ShipmentWorkflowParcel {
  const binding = bound.methods.get(row.id);
  const method = binding
    ? shippingMethodSnapshot.parse(binding.snapshot)
    : null;
  const dispatchedAt = binding?.dispatchedAt ?? null;
  const actions = capabilities(
    row,
    method,
    bound.packages.get(row.id),
    dispatchedAt,
  );
  const writable = can(scope, WRITE);
  return shipmentWorkflowParcel.parse({
    id: row.id,
    version: row.workflowVersion,
    parcel: row.parcel,
    lines: row.lines,
    method: method ? scopedSnapshot(scope, method) : null,
    status: row.status,
    bookingState: row.bookingState,
    cancellationState: row.cancellationState,
    cancellationReason: storedCancellation(row)?.reason ?? null,
    replacesShipmentId: row.workflowReplacesId,
    trackingNumber: row.trackingNumber,
    trackingUrl:
      row.trackingNumber && method
        ? formatShippingTrackingUrl(
            method.trackingUrlTemplate,
            row.trackingNumber,
          )
        : null,
    labelFileId: row.cancellationState === "active" ? row.labelFileId : null,
    handedOverAt: (row.handedOverAt ?? dispatchedAt)?.toISOString() ?? null,
    canEdit: writable && actions.canEdit,
    canCancel: writable && actions.canCancel,
    canBook: writable && actions.canBook,
    canHandover: writable && actions.canHandover,
  });
}

async function outboundParcel(tx: DbTx, scope: Scope, id: string) {
  const row = await shipment(tx, scope, id);
  outboundOnly(row);
  return row;
}

export async function readWorkflowParcel(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<ShipmentWorkflowParcel> {
  await requireShipmentWorkflow(tx, scope);
  const row = await outboundParcel(tx, scope, id);
  return parcelView(scope, row, await bindings(tx, scope, [id]));
}

export async function readShipmentWorkflow(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
): Promise<ShipmentWorkflowDelivery> {
  await requireShipmentWorkflow(tx, scope);
  const { delivery, defaultRecipient } = await fulfilmentReference(
    tx,
    scope,
    deliveryId,
  );
  const rows = await tx.financeShipment.findMany({
    where: {
      ...tenant(scope),
      deliveryId,
      originShipmentId: null,
      bookingState: { not: SUPPLIER_DISPATCHED },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MAX_DELIVERY_PARCELS + 1,
  });
  if (rows.length > MAX_DELIVERY_PARCELS)
    throw new DomainError("SHIPMENT_DELIVERY_LIMIT", 409);
  const [bound, parcelLines] = await Promise.all([
    bindings(
      tx,
      scope,
      rows.map(({ id }) => id),
    ),
    parcelLinesForDelivery(tx, scope, deliveryId),
  ]);
  const recipient = shippingAddress.safeParse(defaultRecipient);
  return {
    deliveryId,
    defaults: {
      methodId:
        salesShippingMethod.nullish().parse(delivery.shippingMethod)?.id ??
        null,
      recipient: recipient.success ? recipient.data : null,
    },
    parcelLines: parcelLines.items,
    items: rows.map((row) => parcelView(scope, row, bound)),
  };
}

function assertVersion(row: Shipment, expectedVersion: number) {
  if (row.workflowVersion !== expectedVersion)
    throw new DomainError("SHIPMENT_VERSION_CONFLICT", 409);
}

export async function editWorkflowShipment(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: ShipmentWorkflowEditInput,
): Promise<ShipmentWorkflowParcel> {
  await requireWorkflowWrite(tx, scope);
  const row = await outboundParcel(tx, scope, id);
  assertVersion(row, input.expectedVersion);
  const bound = await bindings(tx, scope, [id]);
  const binding = bound.methods.get(id);
  const method = binding && shippingMethodSnapshot.parse(binding.snapshot);
  if (
    !method ||
    !capabilities(
      row,
      method,
      bound.packages.get(id),
      binding?.dispatchedAt ?? null,
    ).canEdit
  )
    throw new DomainError("SHIPMENT_EDIT_UNAVAILABLE", 409);
  if (method.type === "pickup" && input.parcel.transport)
    throw new DomainError("SHIPMENT_PICKUP_TRANSPORT_INVALID", 409);
  const lines = input.lines.map(({ lineId, quantity }) => ({
    lineId: lineId.toLowerCase(),
    quantity,
  }));
  const parcel = parcelInput.parse({ ...input.parcel, sender: method.sender });
  const assessment = await acceptShipmentTariff(
    tx,
    scope,
    {
      externalKey: row.externalKey,
      deliveryId: row.deliveryId,
      methodId: method.methodId,
      methodVersion: method.methodVersion,
      parcel: input.parcel,
      lines,
    },
    method,
    id,
  );
  const updated = await tx.financeShipment.update({
    where: { id },
    data: {
      parcel: json(parcel),
      lines: json(lines),
      workflowVersion: { increment: 1 },
    },
  });
  if (assessment.evidence.channelRevision) {
    await tx.logisticsShipmentTariff.create({ data: {
      ...ids(scope), shipmentId: id, methodId: method.methodId, workflowVersion: updated.workflowVersion,
      snapshot: json(assessment), recordedAt: new Date(assessment.evaluatedAt), recordedBy: scope.userId,
    } });
  }
  await audit(tx, scope, "logistics.shipment.parcel_edited", id, {
    version: updated.workflowVersion,
    evaluatedAt: assessment.evaluatedAt,
    methodVersion: method.methodVersion,
  });
  return parcelView(scope, updated, bound);
}

export async function bookWorkflowShipment(
  scope: Scope,
  id: string,
  expectedVersion: number,
  guard?: (tx: DbTx) => Promise<void>,
) {
  await bookShipment(scope, id, {
    expectedVersion,
    async validate(tx, row, phase) {
      await guard?.(tx);
      await requireWorkflowWrite(tx, scope);
      outboundOnly(row);
      const binding = (await bindings(tx, scope, [id])).methods.get(id);
      const method = binding && shippingMethodSnapshot.parse(binding.snapshot);
      if (!method || method.environment !== "test")
        throw new DomainError("SHIPPING_TEST_ACCOUNT_DISABLED", 409);
      if (phase === "provider") {
        await revalidateManagedShipmentTariff(tx, scope, row, method);
      }
    },
  });
  return scoped(scope.workspaceId, scope.projectId, (tx) =>
    readWorkflowParcel(tx, scope, id),
  );
}

export async function reconcileWorkflowBooking(scope: Scope, id: string) {
  await reconcileShipment(scope, id, {
    async validate(tx, row) {
      await requireWorkflowWrite(tx, scope);
      outboundOnly(row);
      const binding = (await bindings(tx, scope, [id])).methods.get(id);
      if (
        !binding ||
        shippingMethodSnapshot.parse(binding.snapshot).environment !== "test"
      )
        throw new DomainError("SHIPPING_TEST_ACCOUNT_DISABLED", 409);
    },
  });
  return scoped(scope.workspaceId, scope.projectId, (tx) =>
    readWorkflowParcel(tx, scope, id),
  );
}

export async function handoverWorkflowShipment(
  tx: DbTx,
  scope: Scope,
  id: string,
  { expectedVersion, ...input }: ShipmentWorkflowHandoverInput,
) {
  await requireWorkflowWrite(tx, scope);
  await outboundParcel(tx, scope, id);
  await dispatchManagedShipment(tx, scope, id, input, expectedVersion);
  return readWorkflowParcel(tx, scope, id);
}

function voidAdapter(row: Shipment, method: ShippingMethodSnapshot | null) {
  const carrier =
    method?.environment === "test" &&
    method.carrierCode?.toLowerCase() === row.carrier
      ? shippingCarrier(row.carrier)
      : null;
  if (!carrier?.void || !carrier.lookupVoid || !row.bookingId)
    throw new DomainError("SHIPMENT_VOID_UNAVAILABLE", 409);
  return carrier;
}

function voidRequest(row: Shipment, requestId: string): CarrierVoidRequest {
  if (!row.bookingId) throw new DomainError("SHIPMENT_VOID_UNAVAILABLE", 409);
  return {
    bookingId: row.bookingId,
    providerReference: row.providerReference,
    requestId: hash({ shipmentId: row.id, requestId }),
  };
}

async function settleCancellation(
  tx: DbTx,
  scope: Scope,
  row: Shipment,
  record: z.infer<typeof cancellationRecord>,
) {
  const updated = await tx.financeShipment.update({
    where: { id: row.id },
    data: {
      cancellationState: "cancelled",
      cancellation: json({ ...record, confirmedAt: new Date().toISOString() }),
      workflowVersion: { increment: 1 },
    },
  });
  await audit(tx, scope, "logistics.shipment.cancelled", row.id, {
    requestId: record.requestId,
    reason: record.reason,
    providerBooking: Boolean(row.bookingId),
    externalConfirmationRecorded: Boolean(record.externalConfirmation),
  });
  return updated;
}

export async function cancelWorkflowShipment(
  scope: Scope,
  id: string,
  input: ShipmentWorkflowCancelInput,
) {
  const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(scope.workspaceId, scope.projectId, fn);
  const intent = await run(async (tx) => {
    await requireWorkflowWrite(tx, scope);
    const row = await outboundParcel(tx, scope, id);
    const bound = await bindings(tx, scope, [id]);
    const prior = storedCancellation(row);
    const requestHash = hash(input);
    if (prior?.requestId === input.requestId) {
      if (prior.requestHash !== requestHash)
        throw new DomainError("RETRY_CONFLICT", 409);
      return { result: parcelView(scope, row, bound) };
    }
    assertVersion(row, input.expectedVersion);
    const binding = bound.methods.get(id);
    const method = binding
      ? shippingMethodSnapshot.parse(binding.snapshot)
      : null;
    if (
      !capabilities(
        row,
        method,
        bound.packages.get(id),
        binding?.dispatchedAt ?? null,
      ).canCancel
    )
      throw new DomainError("SHIPMENT_CANCELLATION_UNAVAILABLE", 409);
    if (!row.bookingId && row.labelFileId && !input.externalConfirmation)
      throw new DomainError(
        "SHIPMENT_EXTERNAL_VOID_CONFIRMATION_REQUIRED",
        409,
      );
    const record = {
      requestId: input.requestId,
      requestHash,
      reason: input.reason,
      requestedAt: new Date().toISOString(),
      externalConfirmation: input.externalConfirmation,
    };
    if (!row.bookingId) {
      return {
        result: parcelView(
          scope,
          await settleCancellation(tx, scope, row, record),
          bound,
        ),
      };
    }
    const carrier = voidAdapter(row, method);
    await tx.financeShipment.update({
      where: { id },
      data: {
        cancellationState: "void_pending",
        cancellation: json(record),
        workflowVersion: { increment: 1 },
      },
    });
    await audit(tx, scope, "logistics.shipment.void_requested", id, {
      requestId: record.requestId,
    });
    return { carrier, request: voidRequest(row, record.requestId) };
  });
  if (intent.result) return intent.result;
  const status = await attemptVoid(() => intent.carrier.void!(intent.request));
  return finishProviderVoid(scope, id, intent.request, status);
}

export async function reconcileWorkflowCancellation(scope: Scope, id: string) {
  const intent = await scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      await requireWorkflowWrite(tx, scope);
      const row = await outboundParcel(tx, scope, id);
      const bound = await bindings(tx, scope, [id]);
      if (row.cancellationState === "cancelled")
        return { result: parcelView(scope, row, bound) };
      if (row.cancellationState !== "void_pending")
        throw new DomainError("RECONCILIATION_NOT_APPLICABLE", 409);
      const binding = bound.methods.get(id);
      const method = binding
        ? shippingMethodSnapshot.parse(binding.snapshot)
        : null;
      const record = storedCancellation(row);
      if (!record)
        throw new DomainError("SHIPMENT_VOID_RECONCILIATION_REQUIRED", 409);
      return {
        carrier: voidAdapter(row, method),
        request: voidRequest(row, record.requestId),
      };
    },
  );
  if (intent.result) return intent.result;
  const status = await attemptVoid(() =>
    intent.carrier.lookupVoid!(intent.request),
  );
  return finishProviderVoid(scope, id, intent.request, status);
}

async function attemptVoid(action: () => Promise<{ status: string }>) {
  try {
    return (await action()).status;
  } catch {
    return "unknown";
  }
}

async function finishProviderVoid(
  scope: Scope,
  id: string,
  request: CarrierVoidRequest,
  status: string,
) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    // The intent was authorized before calling the adapter. Keep its outcome
    // even if the Logistics setting changes while that external call runs.
    const row = await tx.financeShipment.findFirst({
      where: { ...tenant(scope), id },
    });
    if (!row) throw new DomainError("NOT_FOUND", 404);
    outboundOnly(row);
    const bound = await bindings(tx, scope, [id]);
    const record = storedCancellation(row);
    if (
      row.cancellationState !== "void_pending" ||
      !record ||
      hash({ shipmentId: row.id, requestId: record.requestId }) !==
        request.requestId ||
      row.bookingId !== request.bookingId ||
      row.providerReference !== request.providerReference
    )
      return parcelView(scope, row, bound);
    if (status !== "confirmed") {
      await audit(tx, scope, "logistics.shipment.void_pending", id, {
        requestId: record.requestId,
        result: status === "absent" ? "absent" : "unknown",
      });
      return parcelView(scope, row, bound);
    }
    return parcelView(
      scope,
      await settleCancellation(tx, scope, row, record),
      bound,
    );
  });
}
