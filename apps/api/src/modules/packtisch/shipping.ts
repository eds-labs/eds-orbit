import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  packDraftSchema,
  packId,
} from "../../../../../packages/schemas/src/packtisch.ts";
import {
  createManagedShipmentInput,
  dispatchManagedShipmentInput,
} from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import {
  confirmShipmentPackaging,
  dispatchManagedShipment,
  managedShipmentView,
  prepareManagedShipment,
  selectShipmentPackaging,
} from "../logistics/contract.ts";
import { fulfilmentReference } from "../sales/contract.ts";
import { LOGISTICS_WRITE } from "../logistics/contract.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../platform/shared.ts";
import { packTenant } from "../../platform/packtisch/assignments.ts";
import { packPrintPort } from "../../platform/packtisch/print-port.ts";
import { requireCurrentPackInspection, requirePackMaterial } from "./packaging.ts";
import type { StationBinding } from "./stations.ts";

export const packShipmentInput = z.strictObject({
  pieceId: packId,
  packagingReviewed: z.boolean().default(false),
});
export const packHandoverInput = dispatchManagedShipmentInput
  .omit({ externalKey: true, actualCostBasis: true })
  .extend({
    shipmentId: packId,
    requestId: packId,
  });

async function bookedPack(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
) {
  const tenant = packTenant(s);
  const row = await tx.packSession.findFirst({
    where: {
      ...tenant,
      id,
      stationId: station.station.id,
      status: "booked",
      deliveryId: { not: null },
    },
  });
  if (!row?.deliveryId) throw new DomainError("NOT_FOUND", 404);
  const task = await tx.packTask.findFirst({
    where: { ...tenant, id: row.taskId, deliveryId: row.deliveryId },
  });
  if (!task) throw new DomainError("NOT_FOUND", 404);
  return { row, task, deliveryId: row.deliveryId, tenant };
}

function initialShipmentKey(sessionId: string, pieceId: string) {
  return `packtisch:${sessionId}:${pieceId}`;
}

export async function assertPackLabelSource(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  shipmentId: string,
) {
  const scope = packTenant(s);
  const shipment = await tx.financeShipment.findFirst({
    where: { ...scope, id: shipmentId, originShipmentId: null },
    select: { deliveryId: true, cancellationState: true, externalKey: true },
  });
  const session = shipment && await tx.packSession.findFirst({
    where: {
      ...scope,
      deliveryId: shipment.deliveryId,
      stationId: station.station.id,
      status: "booked",
    },
    select: { id: true, draft: true },
  });
  if (!shipment || !session) throw new DomainError("NOT_FOUND", 404);
  const draft = packDraftSchema.parse(session.draft);
  if (draft.nextPieceNumber !== undefined) {
    await requirePackShipmentBinding(tx, s, session.id, shipmentId);
    if (shipment.cancellationState !== "active")
      throw new DomainError("PACKTISCH_SHIPMENT_NOT_ACTIVE", 409);
    throw new DomainError("PACKTISCH_LABEL_REVIEW_REQUIRED", 409);
  }
  if (!draft.pieces.some((piece) => shipment.externalKey === initialShipmentKey(session.id, piece.id)))
    throw new DomainError("NOT_FOUND", 404);
  if (shipment.cancellationState !== "active")
    throw new DomainError("PACKTISCH_SHIPMENT_NOT_ACTIVE", 409);
}

async function requirePackShipmentBinding(
  tx: DbTx,
  s: Scope,
  sessionId: string,
  shipmentId: string,
) {
  const scope = packTenant(s);
  const bound = await tx.packPieceShipment.findFirst({
    where: { ...scope, sessionId, shipmentId },
  });
  if (!bound) throw new DomainError("NOT_FOUND", 404);
  const current = await tx.packPieceShipment.findFirst({
    where: { ...scope, sessionId, pieceId: bound.pieceId },
    orderBy: { generation: "desc" },
  });
  if (current?.shipmentId !== shipmentId)
    throw new DomainError("PACKTISCH_SHIPMENT_NOT_ACTIVE", 409);
  return bound;
}

export async function packShipmentStatus(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
) {
  const { row, deliveryId, tenant } = await bookedPack(tx, s, station, id);
  const logistics = moduleScope(s, "logistics");
  const draft = packDraftSchema.parse(row.draft);
  const bindings = draft.nextPieceNumber !== undefined
    ? await tx.packPieceShipment.findMany({
      where: { ...tenant, sessionId: id, deliveryId },
      orderBy: { generation: "desc" },
    })
    : null;
  const byPiece = new Map(
    draft.pieces.flatMap((piece) => {
      const current = bindings?.find(({ pieceId }) => pieceId === piece.id);
      return current ? [[piece.id, current.shipmentId] as const] : [];
    }),
  );
  const existing = await tx.financeShipment.findMany({
    where: {
      ...tenant,
      deliveryId,
      originShipmentId: null,
      ...(bindings
        ? { id: { in: [...byPiece.values()] } }
        : { externalKey: { in: draft.pieces.map(({ id: pieceId }) => initialShipmentKey(id, pieceId)) } }),
    },
    select: { id: true, cancellationState: true },
    orderBy: { id: "asc" },
  });
  const active = existing.filter(({ cancellationState }) => cancellationState === "active");
  const shipments = await Promise.all(
    active.map((shipment) => managedShipmentView(tx, logistics, shipment.id)),
  );
  const stateByShipment = new Map(existing.map(({ id, cancellationState }) => [id, cancellationState]));
  const printJobs = await packPrintPort().listStationPrintStatus(
    tx,
    moduleScope(s, "sales"),
    { site: station.station.site, workplace: station.station.id },
    [
      { kind: "delivery", sourceId: deliveryId },
      ...shipments.flatMap((shipment) => shipment.labelFileId
        ? [{ kind: "label" as const, sourceId: shipment.shipmentId, labelFileId: shipment.labelFileId }]
        : []),
    ],
  );
  return {
    deliveryId, shipments, printJobs,
    ...(bindings && {
      pieces: draft.pieces.map(({ id: pieceId }) => {
        const shipmentId = byPiece.get(pieceId) ?? null;
        return { pieceId, shipmentId, cancellationState: shipmentId ? stateByShipment.get(shipmentId) ?? null : null };
      }),
    }),
  };
}

export async function preparePackShipment(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  input: z.output<typeof packShipmentInput>,
  multiParcel = false,
) {
  const { pieceId } = input;
  const { row, task, deliveryId, tenant } = await bookedPack(
    tx,
    s,
    station,
    id,
  );
  const logistics = moduleScope(s, "logistics");
  authorize(logistics, LOGISTICS_WRITE);
  const draft = packDraftSchema.parse(row.draft);
  const piece = draft.pieces.find((piece) => piece.id === pieceId);
  if (!piece?.dimensionsMm || !piece.weightG || !piece.positions.length)
    throw new DomainError("PACKTISCH_PARCEL_INPUT_REQUIRED", 409);
  const requireInspection = draft.nextPieceNumber !== undefined;
  const existingLink = requireInspection
    ? await tx.packPieceShipment.findFirst({
      where: { ...tenant, sessionId: id, pieceId },
      orderBy: { generation: "desc" },
    })
    : null;
  if (existingLink) {
    const shipment = await tx.financeShipment.findFirst({
      where: { ...tenant, id: existingLink.shipmentId, deliveryId, originShipmentId: null },
      select: { cancellationState: true },
    });
    if (shipment?.cancellationState !== "active")
      throw new DomainError("PACKTISCH_SHIPMENT_NOT_ACTIVE", 409);
    return managedShipmentView(tx, logistics, existingLink.shipmentId);
  }
  if (requireInspection && !multiParcel)
    throw new DomainError("PACKTISCH_MULTI_PARCEL_DISABLED", 409);
  if (requireInspection && !piece.shipmentLines?.length)
    throw new DomainError("PACKTISCH_DELIVERY_PORTION_MISMATCH", 409);
  const inspected = requireInspection
    ? await requireCurrentPackInspection(tx, logistics, piece, task)
    : null;
  const packagingReviewed = requireInspection || input.packagingReviewed;
  const { defaultRecipient } = await fulfilmentReference(
    tx,
    logistics,
    deliveryId,
  );
  const [lengthMm, widthMm, heightMm] = piece.dimensionsMm;
  const portions = new Map<string, Prisma.Decimal>();
  for (const { lineId, quantity } of piece.positions)
    portions.set(
      lineId,
      (portions.get(lineId) ?? new Prisma.Decimal(0)).plus(quantity),
    );
  const parsed = createManagedShipmentInput.safeParse({
    deliveryId,
    externalKey: initialShipmentKey(id, pieceId),
    methodId: task.methodId,
    methodVersion: task.methodRevision,
    parcel: {
      recipient: defaultRecipient,
      weightGrams: piece.weightG,
      lengthMm,
      widthMm,
      heightMm,
    },
    lines: piece.shipmentLines ?? [...portions].map(([lineId, quantity]) => ({
      lineId,
      quantity: quantity.toNumber(),
    })),
  });
  if (!parsed.success)
    throw new DomainError("PACKTISCH_PARCEL_INPUT_REQUIRED", 409);
  const existing = await tx.financeShipment.findFirst({
    where: { ...tenant, deliveryId, externalKey: parsed.data.externalKey },
  });

  if (requireInspection && existing)
    throw new DomainError("PACKTISCH_SHIPMENT_UNBOUND", 409);

  const method = await tx.logisticsShippingMethod.findFirst({
    where: {
      ...tenant,
      id: task.methodId,
      version: task.methodRevision,
      active: true,
    },
  });
  if (!existing && !method)
    throw new DomainError("PACKTISCH_SHIPPING_CHANGED", 409);
  const shipment = await prepareManagedShipment(tx, logistics, parsed.data);
  if (piece.packagingId) {
    const previous = await tx.logisticsShipmentPackaging.findFirst({
      where: { ...tenant, shipmentId: shipment.shipmentId },
      select: { packagingId: true, confirmedAt: true },
    });
    const packaging = await tx.logisticsPackaging.findFirst({
      where: { ...tenant, id: piece.packagingId, active: true },
      select: { id: true, version: true, trackMaterial: true },
    });
    if (!packaging || (previous && previous.packagingId !== packaging.id))
      throw new DomainError("PACKAGING_VERSION_CONFLICT", 409);
    if (!previous) {
      await selectShipmentPackaging(tx, logistics, shipment.shipmentId, {
        requestKey: piece.id,
        packagingId: packaging.id,
        version: packaging.version,
        manualReviewConfirmed: packagingReviewed,
      });
    }
    if (packagingReviewed && !previous?.confirmedAt && (requireInspection || !packaging.trackMaterial)) {
      if (requireInspection)
        await requirePackMaterial(tx, s, station.station.warehouseId, piece, inspected, new Map());
      await confirmShipmentPackaging(tx, logistics, shipment.shipmentId, {
        requestKey: piece.id,
        confirmed: true,
        ...(requireInspection && piece.material && {
          materialItemId: piece.material.itemId,
          traceId: piece.material.traceId,
        }),
      });
    }
  }
  if (requireInspection) {
    await tx.packPieceShipment.create({
      data: { ...tenant, sessionId: id, pieceId, deliveryId, shipmentId: shipment.shipmentId, generation: 1 },
    });
  }
  return shipment;
}

export async function handoverPackShipment(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  input: z.infer<typeof packHandoverInput>,
) {
  const { deliveryId, tenant } = await bookedPack(tx, s, station, id);
  const { shipmentId, requestId, ...body } = input;
  await assertPackLabelSource(tx, s, station, shipmentId);
  const shipment = await tx.financeShipment.findFirst({
    where: { ...tenant, deliveryId, id: shipmentId },
  });
  if (!shipment) throw new DomainError("NOT_FOUND", 404);
  if (!shipment.labelFileId)
    throw new DomainError("PACKTISCH_LABEL_REQUIRED", 409);
  const logistics = moduleScope(s, "logistics");
  authorize(logistics, LOGISTICS_WRITE);
  if (
    (await managedShipmentView(tx, logistics, shipment.id)).method
      .environment !== "manual"
  )
    throw new DomainError("PACKTISCH_MANUAL_PDF_REQUIRED", 409);
  return dispatchManagedShipment(tx, logistics, shipment.id, {
    ...body,
    externalKey: `packtisch:${requestId}`,
  });
}
