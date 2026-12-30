import { authorizeActualShippingCost } from "./shipping-cost-access.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  externalReturnDispatchView,
  type ExternalReturnDispatchInput,
} from "../../../../../packages/schemas/src/logistics-return-label.ts";
import { fileRow, storeFileWithReference } from "../../platform/files/files.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireProductOperationAllowed } from "../inventory/contract.ts";
import {
  managedDispatched,
  managedPending,
  returnOriginEligible,
} from "./shipment-modes.ts";
import {
  appendTrackingEvent,
  assertShipmentHandoff,
  previewShipmentOperation,
  shipment,
} from "./service.ts";

async function boundReturn(tx: DbTx, scope: Scope, caseId: string) {
  const request = await tx.financeReturnCase.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: caseId,
    },
  });
  if (!request) throw new DomainError("NOT_FOUND", 404);
  const inbound = await shipment(tx, scope, request.shipmentId);
  const origin = await shipment(tx, scope, request.originShipmentId);
  if (
    !returnOriginEligible(origin) ||
    inbound.originShipmentId !== origin.id ||
    inbound.companyId !== request.companyId ||
    origin.companyId !== inbound.companyId ||
    inbound.deliveryId !== origin.deliveryId
  )
    throw new DomainError("RETURN_ORIGIN_INVALID", 409);
  return { request, inbound };
}

function requirePending({
  request,
  inbound,
}: Awaited<ReturnType<typeof boundReturn>>) {
  if (
    request.state !== "requested" ||
    inbound.bookingState !== managedPending ||
    inbound.status !== "pending"
  )
    throw new DomainError("RETURN_EXTERNAL_LABEL_UNAVAILABLE", 409);
}

export async function assertReturnLabelUploadAllowed(
  tx: DbTx,
  scope: Scope,
  caseId: string,
) {
  const binding = await boundReturn(tx, scope, caseId);
  requirePending(binding);
  requireProductOperationAllowed(
    await previewShipmentOperation(tx, scope, binding.inbound.id),
  );
  return binding.inbound;
}

class AlreadyStaged extends Error {
  constructor(readonly fileId: string) {
    super("Return PDF already staged");
  }
}

export async function stageExternalReturnLabel(
  scope: Scope,
  caseId: string,
  bytes: Uint8Array,
) {
  try {
    return await storeFileWithReference(
      scope,
      {
        moduleId: "logistics",
        mime: "application/pdf",
        name: `return-${caseId}.pdf`,
        bytes,
      },
      async (tx, file) => {
        const inbound = await assertReturnLabelUploadAllowed(tx, scope, caseId);
        if (inbound.labelFileId) {
          const previous = await fileRow(tx, scope, inbound.labelFileId);
          if (previous.sha256 === file.sha256)
            throw new AlreadyStaged(previous.id);
        }
        await tx.financeShipment.update({
          where: { id: inbound.id },
          data: { labelFileId: file.id },
        });
        await audit(tx, scope, "logistics.return.label_staged", caseId, {
          shipmentId: inbound.id,
          fileId: file.id,
        });
        return { id: file.id };
      },
    );
  } catch (error) {
    if (error instanceof AlreadyStaged) return { id: error.fileId };
    throw error;
  }
}

function dispatchView(inbound: Awaited<ReturnType<typeof shipment>>) {
  return externalReturnDispatchView.parse({
    shipmentId: inbound.id,
    bookingState: inbound.bookingState,
    status: inbound.status,
    trackingNumber: inbound.trackingNumber,
    labelFileId: inbound.labelFileId,
  });
}

export async function dispatchExternalReturn(
  tx: DbTx,
  scope: Scope,
  caseId: string,
  input: ExternalReturnDispatchInput,
) {
  authorizeActualShippingCost(scope, input);
  const binding = await boundReturn(tx, scope, caseId);
  const { inbound } = binding;
  const externalKey = "return-handoff:" + hash(input);
  if (inbound.bookingState === managedDispatched) {
    const replay = await tx.financeTrackingEvent.findFirst({
      where: {
        projectId: scope.projectId,
        shipmentId: inbound.id,
        externalKey,
        state: "in_transit",
      },
      select: { id: true },
    });
    if (!replay) throw new DomainError("RETRY_CONFLICT", 409);
    return dispatchView(inbound);
  }
  requirePending(binding);
  if (!inbound.labelFileId && !input.trackingNumber)
    throw new DomainError("RETURN_EXTERNAL_EVIDENCE_REQUIRED", 422);
  if (inbound.labelFileId) {
    const file = await fileRow(tx, scope, inbound.labelFileId);
    if (file.moduleId !== "logistics" || file.mime !== "application/pdf")
      throw new DomainError("SHIPPING_LABEL_FILE_INVALID", 409);
  }
  await assertShipmentHandoff(tx, scope, inbound, true);

  const dispatchedAt = new Date();
  const updated = await tx.financeShipment.update({
    where: { id: inbound.id },
    data: {
      bookingState: managedDispatched,
      trackingNumber: input.trackingNumber ?? null,
      costMinor: input.actualCost?.minorAmount ?? null,
      currency: input.actualCost?.currency ?? null,
    },
  });
  await appendTrackingEvent(
    tx,
    scope,
    updated,
    { state: "in_transit", externalKey },
    dispatchedAt,
  );
  await audit(tx, scope, "logistics.return.dispatched_externally", caseId, {
    shipmentId: inbound.id,
    hasLabel: Boolean(inbound.labelFileId),
    hasTracking: Boolean(input.trackingNumber),
    actualCostRecorded: input.actualCost !== undefined,
  });
  return dispatchView(await shipment(tx, scope, inbound.id));
}
