import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  shipmentInput,
  type TrackingInput,
} from "../../../../../packages/schemas/src/customer-shipping.ts";
import {
  dispatchDirectFulfillment,
  requestDirectFulfillment,
} from "../../../../../packages/schemas/src/direct-fulfillment.ts";
import { dropshippingCountry } from "../../../../../packages/schemas/src/purchasing-dropshipping.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import { recordTracking, shipment, SUPPLIER_DISPATCHED } from "./service.ts";

const supplierDispatchInput = z.strictObject({
  deliveryId: z.uuid(),
  companyId: z.uuid(),
  lines: shipmentInput.shape.lines,
  requestId: requestDirectFulfillment.shape.requestId,
  carrier: dispatchDirectFulfillment.shape.carrier,
  service: dispatchDirectFulfillment.shape.service,
  trackingNumber: dispatchDirectFulfillment.shape.trackingNumber,
  occurredAt: dispatchDirectFulfillment.shape.occurredAt,
  country: dropshippingCountry,
});

async function authorizeSupplierDispatch(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "logistics"), WRITE);
}

/** The workflow supplies delivery evidence from the Sales owner in this transaction. */
export async function createSupplierDispatch(
  tx: DbTx,
  scope: Scope,
  raw: z.input<typeof supplierDispatchInput>,
) {
  await authorizeSupplierDispatch(tx, scope);
  const input = supplierDispatchInput.parse(raw);
  if (
    new Set(input.lines.map(({ lineId }) => lineId)).size !== input.lines.length
  )
    throw new DomainError("SHIPMENT_LINES_DUPLICATED", 422);
  const externalKey = `supplier-dispatch:${input.deliveryId}`;
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const occurredAt = new Date(input.occurredAt).toISOString();
  const lines = [...input.lines].sort((a, b) =>
    a.lineId.localeCompare(b.lineId),
  );
  const requestHash = hash({ ...input, occurredAt, lines });
  const old = await tx.financeShipment.findFirst({
    where: {
      ...tenant,
      deliveryId: input.deliveryId,
      bookingState: SUPPLIER_DISPATCHED,
    },
    select: {
      id: true,
      requestHash: true,
      trackingNumber: true,
    },
  });
  if (old) {
    if (old.requestHash !== requestHash || !old.trackingNumber)
      throw new DomainError("RETRY_CONFLICT", 409);
    return { shipmentId: old.id, trackingNumber: old.trackingNumber };
  }

  const identity = ids(scope);
  const { id } = await tx.financeShipment.create({
    data: {
      ...identity,
      deliveryId: input.deliveryId,
      companyId: input.companyId,
      externalKey,
      requestHash,
      carrier: input.carrier,
      service: input.service,
      parcel: json({ recipient: { country: input.country } }),
      lines: json(lines),
      providerReference: `orbit:supplier:${scope.projectId}:${identity.id}`,
      bookingState: SUPPLIER_DISPATCHED,
      trackingNumber: input.trackingNumber,
    },
    select: { id: true },
  });
  await recordTracking(tx, scope, id, {
    externalKey: "supplier-dispatch",
    state: "in_transit",
    occurredAt,
  });
  await audit(tx, scope, "shipping.supplier_dispatch_recorded", id, {
    deliveryId: input.deliveryId,
  });
  return { shipmentId: id, trackingNumber: input.trackingNumber };
}

export async function recordSupplierTracking(
  tx: DbTx,
  scope: Scope,
  shipmentId: string,
  input: TrackingInput,
) {
  await authorizeSupplierDispatch(tx, scope);
  const row = await shipment(tx, scope, shipmentId);
  if (row.bookingState !== SUPPLIER_DISPATCHED)
    throw new DomainError("NOT_FOUND", 404);
  const { id, state, occurredAt, notified } = await recordTracking(
    tx,
    scope,
    shipmentId,
    input,
  );
  return { id, state, occurredAt, notified };
}
