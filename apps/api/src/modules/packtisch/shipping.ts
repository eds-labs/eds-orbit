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

export async function packShipmentStatus(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
) {
  const { deliveryId } = await bookedPack(tx, s, station, id);
  const logistics = moduleScope(s, "logistics");
  const existing = await tx.financeShipment.findMany({
    where: { ...packTenant(s), deliveryId },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const shipments = await Promise.all(
    existing.map((shipment) => managedShipmentView(tx, logistics, shipment.id)),
  );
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
  return { deliveryId, shipments, printJobs };
}

export async function preparePackShipment(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  input: z.output<typeof packShipmentInput>,
) {
  const { pieceId, packagingReviewed } = input;
  const { row, task, deliveryId, tenant } = await bookedPack(
    tx,
    s,
    station,
    id,
  );
  const logistics = moduleScope(s, "logistics");
  authorize(logistics, LOGISTICS_WRITE);
  const piece = packDraftSchema
    .parse(row.draft)
    .pieces.find((piece) => piece.id === pieceId);
  if (!piece?.dimensionsMm || !piece.weightG || !piece.positions.length)
    throw new DomainError("PACKTISCH_PARCEL_INPUT_REQUIRED", 409);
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
    externalKey: `packtisch:${id}:${pieceId}`,
    methodId: task.methodId,
    methodVersion: task.methodRevision,
    parcel: {
      recipient: defaultRecipient,
      weightGrams: piece.weightG,
      lengthMm,
      widthMm,
      heightMm,
    },
    lines: [...portions].map(([lineId, quantity]) => ({
      lineId,
      quantity: quantity.toNumber(),
    })),
  });
  if (!parsed.success)
    throw new DomainError("PACKTISCH_PARCEL_INPUT_REQUIRED", 409);
  const existing = await tx.financeShipment.findFirst({
    where: { ...tenant, deliveryId, externalKey: parsed.data.externalKey },
  });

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
    if (
      packagingReviewed &&
      !packaging.trackMaterial &&
      !previous?.confirmedAt
    ) {
      await confirmShipmentPackaging(tx, logistics, shipment.shipmentId, {
        requestKey: piece.id,
        confirmed: true,
      });
    }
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
