import { publishParcelWorkflowEvent } from "./erp-events.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { managedParcel } from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  shipmentPackagingSnapshot,
  type ConfirmShipmentPackagingInput,
  type Packaging,
  type SelectShipmentPackagingInput,
  type ShipmentPackagingDetails,
  type UndoShipmentPackagingInput,
} from "../../../../../packages/schemas/src/logistics-packaging.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assertProductOperation,
  availablePackagingPositions,
  consumePackagingMaterial,
  returnPackagingMaterial,
  shipmentArticleLogistics,
  shipmentPackagingContents,
  validatePackagingMaterial,
} from "../inventory/contract.ts";
import { shipmentRegulatoryItems } from "../sales/contract.ts";
import {
  activePackaging,
  packagingTenant,
  viewPackaging,
} from "./packaging-catalog.ts";
import { SETTINGS, WRITE } from "./permissions.ts";
import { managedPending, pickupPending } from "./shipment-modes.ts";
import { shippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import {
  assertShipmentHandoff,
  shipment,
  shipmentPositions,
} from "./service.ts";

type Shipment = Awaited<ReturnType<typeof shipment>>;
type Measures = {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  shippingWeightGrams: number;
};
type Contents = Measures & {
  articleId: string;
  unitCode: string;
  level?: "carton" | "pallet";
};
type Recommendation = ShipmentPackagingDetails["recommendation"];

function unpackable(row: Shipment) {
  return (
    !row.originShipmentId &&
    ["pending", "booked", managedPending, pickupPending].includes(
      row.bookingState,
    ) &&
    (row.status === "pending" || row.status === "label_created")
  );
}

function adjustable(row: Shipment) {
  return row.cancellationState === "active" && unpackable(row);
}

function canReturnPackaging(row: Shipment) {
  return row.cancellationState !== "void_pending" && unpackable(row);
}

function requireAdjustable(row: Shipment) {
  if (!adjustable(row))
    throw new DomainError("PACKAGING_SHIPMENT_NOT_ADJUSTABLE", 409);
}

function selectionRecord(tx: DbTx, scope: Scope, shipmentId: string) {
  return tx.logisticsShipmentPackaging.findFirst({
    where: { ...packagingTenant(scope), shipmentId },
  });
}

function known(values: {
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  shippingWeightGrams: number | null;
}): values is Measures {
  return (
    values.lengthMm !== null &&
    values.widthMm !== null &&
    values.heightMm !== null &&
    values.shippingWeightGrams !== null
  );
}

async function contents(
  tx: DbTx,
  scope: Scope,
  row: Shipment,
): Promise<Contents | null> {
  const { physicalItems, hasUnidentifiedItems } = await shipmentRegulatoryItems(
    tx,
    scope,
    row.deliveryId,
    shipmentPositions.parse(row.lines),
  );
  if (hasUnidentifiedItems || physicalItems.length !== 1) return null;
  const { articleId, quantity, unit } = physicalItems[0]!;
  if (quantity === "1" && unit) {
    const profile = (
      await shipmentArticleLogistics(tx, scope, [articleId])
    ).get(articleId);
    if (profile && known(profile))
      return { ...profile, articleId, unitCode: unit };
    return null;
  }

  const { packages } = await shipmentPackagingContents(tx, scope, articleId);
  const matching = packages.filter(
    ({ baseQuantity }) => String(baseQuantity) === quantity,
  );
  if (matching.length !== 1) return null;
  const unitPackage = matching[0]!;
  return known(unitPackage) ? { ...unitPackage, articleId } : null;
}

function compatible(packaging: Packaging, service: string) {
  return (
    !packaging.compatibleServices.length ||
    packaging.compatibleServices.includes(service)
  );
}

function dimensionsFit(content: number[], container: number[]) {
  const size = content.sort((left, right) => left - right);
  const limit = container.sort((left, right) => left - right);
  return size.every((dimension, index) => dimension <= limit[index]!);
}

function fits(item: Contents, packaging: Packaging) {
  return (
    (item.level !== "pallet" || packaging.type === "pallet") &&
    item.shippingWeightGrams <= packaging.maxPayloadGrams &&
    dimensionsFit(
      [item.lengthMm, item.widthMm, item.heightMm],
      [
        packaging.innerLengthMm,
        packaging.innerWidthMm,
        packaging.innerHeightMm,
      ],
    )
  );
}

function parcelMeasures(row: Shipment) {
  const { lengthMm, widthMm, heightMm, weightGrams } = managedParcel.parse(
    row.parcel,
  );
  if (weightGrams === null) throw new DomainError("SHIPPING_WEIGHT_REQUIRED", 409);
  return { lengthMm, widthMm, heightMm, weightGrams };
}

function parcelIssue(
  packaging: Packaging,
  parcel: ReturnType<typeof parcelMeasures>,
) {
  const payload = parcel.weightGrams - packaging.tareGrams;
  if (payload <= 0 || payload > packaging.maxPayloadGrams)
    return "PACKAGING_PAYLOAD_INVALID";
  if (
    !dimensionsFit(
      [
        packaging.outerLengthMm,
        packaging.outerWidthMm,
        packaging.outerHeightMm,
      ],
      [parcel.lengthMm, parcel.widthMm, parcel.heightMm],
    )
  )
    return "PACKAGING_PARCEL_TOO_SMALL";
  return null;
}

export function assertShipmentPackagingMeasures(
  packaging: Packaging,
  service: string,
  parcel: ReturnType<typeof parcelMeasures>,
) {
  if (!compatible(packaging, service))
    throw new DomainError("PACKAGING_SERVICE_INCOMPATIBLE", 409);
  const issue = parcelIssue(packaging, parcel);
  if (issue) throw new DomainError(issue, 409);
}

function outerVolume(item: Packaging) {
  return item.outerLengthMm * item.outerWidthMm * item.outerHeightMm;
}

const manual = (reason: string): Recommendation => ({
  status: "manual_review",
  reason,
  packagingId: null,
});

async function positionsFor(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
): Promise<Map<string, ShipmentPackagingDetails["materialPositions"]>> {
  if (!articleIds.length)
    return new Map<string, ShipmentPackagingDetails["materialPositions"]>();
  try {
    return await availablePackagingPositions(tx, scope, articleIds);
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.status === 403 ||
        (error.status === 404 &&
          [
            "INVENTORY_DISABLED",
            "MODULE_NOT_AVAILABLE",
            "MODULE_NOT_FOUND",
          ].includes(error.code)))
    )
      return new Map();
    throw error;
  }
}

async function recommend(
  tx: DbTx,
  scope: Scope,
  row: Shipment,
): Promise<Recommendation> {
  const item = await contents(tx, scope, row);
  if (!item) return manual("PACKAGING_CONTENTS_UNKNOWN");
  const tenant = packagingTenant(scope);
  const [records, preference, method] = await Promise.all([
    tx.logisticsPackaging.findMany({
      where: { ...tenant, active: true },
      orderBy: { code: "asc" },
    }),
    tx.logisticsPackagingPreference.findFirst({
      where: { ...tenant, articleId: item.articleId, unitCode: item.unitCode },
      select: { packagingId: true },
    }),
    tx.logisticsShipmentMethod.findFirst({
      where: { ...tenant, shipmentId: row.id },
      select: { snapshot: true },
    }),
  ]);

  const parcel = parcelMeasures(row);
  const candidates = records
    .map((record) => viewPackaging(record, false))
    .filter(
      (record) =>
        compatible(record, row.service) &&
        fits(item, record) &&
        !parcelIssue(record, parcel),
    );
  const articles = [
    ...new Set(
      candidates.flatMap(({ trackMaterial, materialArticleId }) =>
        trackMaterial && materialArticleId ? [materialArticleId] : [],
      ),
    ),
  ];
  const positions = await positionsFor(tx, scope, articles);
  const eligible = candidates.filter(
    ({ trackMaterial, materialArticleId }) =>
      !trackMaterial ||
      (materialArticleId &&
        positions
          .get(materialArticleId)
          ?.some(({ available }) => available >= 1)),
  );
  const defaultPackagingId = method
    ? shippingMethodSnapshot.parse(method.snapshot).defaultPackagingId
    : null;
  const chosen =
    eligible.find(({ id }) => id === defaultPackagingId) ??
    eligible.find(({ id }) => id === preference?.packagingId) ??
    eligible.sort(
      (left, right) =>
        outerVolume(left) - outerVolume(right) ||
        left.tareGrams - right.tareGrams,
    )[0];
  return chosen
    ? { status: "recommended", reason: null, packagingId: chosen.id }
    : manual("PACKAGING_NO_MATCH");
}

export async function shipmentPackagingDetails(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<ShipmentPackagingDetails> {
  const row = await shipment(tx, scope, id);
  const selection = await selectionRecord(tx, scope, id);
  const canChange = adjustable(row) && can(scope, WRITE);
  const canUndo =
    canReturnPackaging(row) &&
    can(scope, SETTINGS) &&
    Boolean(selection?.confirmedAt && !selection.returnedAt);
  const recommendation =
    !selection && adjustable(row)
      ? await recommend(tx, scope, row)
      : manual("PACKAGING_NOT_REQUIRED");
  if (!selection)
    return {
      selection: null,
      canChange,
      canUndo,
      recommendation,
      materialPositions: [],
    };
  const snapshot = shipmentPackagingSnapshot.parse(selection.snapshot);
  const { materialArticleId, trackMaterial } = snapshot.packaging;
  const available =
    !selection.confirmedAt && canChange && trackMaterial && materialArticleId
      ? ((await positionsFor(tx, scope, [materialArticleId])).get(
          materialArticleId,
        ) ?? [])
      : [];
  return {
    selection: {
      id: selection.id,
      packagingId: selection.packagingId,
      snapshot: {
        ...snapshot,
        packaging: can(scope, SETTINGS)
          ? snapshot.packaging
          : { ...snapshot.packaging, costAmount: null, costCurrency: null },
      },
      confirmedAt: selection.confirmedAt?.toISOString() ?? null,
      returnedAt: selection.returnedAt?.toISOString() ?? null,
      materialItemId: selection.materialItemId,
      consumptionMovementId: selection.consumptionMovementId,
      returnMovementId: selection.returnMovementId,
    },
    canChange: canChange && !selection.confirmedAt,
    canUndo,
    recommendation,
    materialPositions: available,
  };
}

export async function selectShipmentPackaging(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: SelectShipmentPackagingInput,
) {
  const row = await shipment(tx, scope, id);
  const existing = await selectionRecord(tx, scope, id);
  const selectionKey = hash(input);
  if (existing) {
    if (existing.selectionKey !== selectionKey)
      throw new DomainError("PACKAGING_ALREADY_SELECTED", 409);
    return shipmentPackagingDetails(tx, scope, id);
  }
  requireAdjustable(row);
  const packaging = viewPackaging(
    await activePackaging(tx, scope, input.packagingId),
    true,
  );
  if (packaging.version !== input.version)
    throw new DomainError("PACKAGING_VERSION_CONFLICT", 409);
  const parcel = parcelMeasures(row);
  assertShipmentPackagingMeasures(packaging, row.service, parcel);

  const item = await contents(tx, scope, row);
  if (item && !fits(item, packaging))
    throw new DomainError("PACKAGING_CONTENTS_DO_NOT_FIT", 409);
  if (!item && !input.manualReviewConfirmed)
    throw new DomainError("PACKAGING_MANUAL_REVIEW_REQUIRED", 409);
  const snapshot = shipmentPackagingSnapshot.parse({
    packaging,
    parcel,
    service: row.service,
    manualReview: !item,
  });
  await tx.logisticsShipmentPackaging.create({
    data: {
      ...ids(scope),
      shipmentId: row.id,
      packagingId: packaging.id,
      selectionKey,
      snapshot: json(snapshot),
    },
  });
  await tx.financeShipment.update({
    where: { id: row.id },
    data: { workflowVersion: { increment: 1 } },
  });
  await audit(tx, scope, "logistics.shipment.packaging.selected", row.id, {
    packagingId: packaging.id,
    version: packaging.version,
  });
  return shipmentPackagingDetails(tx, scope, id);
}

export async function confirmShipmentPackaging(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: ConfirmShipmentPackagingInput,
) {
  const row = await shipment(tx, scope, id);
  const selection = await selectionRecord(tx, scope, id);
  if (!selection) throw new DomainError("PACKAGING_NOT_SELECTED", 409);
  const confirmationKey = hash(input);
  if (selection.confirmationKey) {
    if (selection.confirmationKey !== confirmationKey)
      throw new DomainError("PACKAGING_CONFIRMATION_CONFLICT", 409);
    return shipmentPackagingDetails(tx, scope, id);
  }
  requireAdjustable(row);
  const assessment = await assertShipmentHandoff(tx, scope, row);
  const { packaging } = shipmentPackagingSnapshot.parse(selection.snapshot);
  let materialItemId: string | null = null;
  let consumptionMovementId: string | null = null;
  if (packaging.trackMaterial) {
    if (!input.materialItemId || !packaging.materialArticleId)
      throw new DomainError("PACKAGING_MATERIAL_POSITION_REQUIRED", 409);
    const movement = await consumePackagingMaterial(tx, scope, {
      shipmentId: id,
      articleId: packaging.materialArticleId,
      itemId: input.materialItemId,
      traceId: input.traceId,
      destinationCountry: assessment.destinationCountry,
      shipment: assessment.shipment,
    });
    materialItemId = input.materialItemId;
    consumptionMovementId = movement.movementId;
  } else {
    if (input.materialItemId || input.traceId) {
      throw new DomainError("PACKAGING_MATERIAL_NOT_TRACKED", 409);
    }
    if (packaging.materialArticleId) {
      await validatePackagingMaterial(
        tx,
        scope,
        packaging.materialArticleId,
        false,
      );
      await assertProductOperation(tx, scope, {
        action: "dispatch",
        items: [{ articleId: packaging.materialArticleId, quantity: "1" }],
        destinationCountry: assessment.destinationCountry,
        shipment: assessment.shipment,
        reference: assessment.reference,
      });
    }
  }

  await tx.logisticsShipmentPackaging.update({
    where: { id: selection.id },
    data: {
      materialItemId,
      consumptionMovementId,
      confirmationKey,
      confirmedAt: new Date(),
    },
  });
  await tx.financeShipment.update({
    where: { id: id },
    data: { workflowVersion: { increment: 1 } },
  });
  await audit(tx, scope, "logistics.shipment.packaging.confirmed", id, {
    packagingId: packaging.id,
    consumptionMovementId,
  });
  await publishParcelWorkflowEvent(tx, scope, "package_packed", row);
  return shipmentPackagingDetails(tx, scope, id);
}

export async function undoShipmentPackaging(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: UndoShipmentPackagingInput,
) {
  const row = await shipment(tx, scope, id);
  const selection = await selectionRecord(tx, scope, id);
  if (!selection?.confirmedAt)
    throw new DomainError("PACKAGING_NOT_CONFIRMED", 409);
  const returnKey = hash(input);
  if (selection.returnKey) {
    if (selection.returnKey !== returnKey)
      throw new DomainError("PACKAGING_RETURN_CONFLICT", 409);
    return shipmentPackagingDetails(tx, scope, id);
  }
  if (!canReturnPackaging(row))
    throw new DomainError("PACKAGING_SHIPMENT_NOT_ADJUSTABLE", 409);

  const { packaging } = shipmentPackagingSnapshot.parse(selection.snapshot);
  let returnMovementId: string | null = null;
  if (packaging.trackMaterial) {
    if (
      !packaging.materialArticleId ||
      !selection.materialItemId ||
      !selection.consumptionMovementId
    ) {
      throw new DomainError("PACKAGING_MATERIAL_MOVEMENT_UNAVAILABLE", 409);
    }
    const movement = await returnPackagingMaterial(tx, scope, {
      shipmentId: id,
      articleId: packaging.materialArticleId,
      itemId: selection.materialItemId,
      movementId: selection.consumptionMovementId,
    });
    returnMovementId = movement.movementId;
  }
  await tx.logisticsShipmentPackaging.update({
    where: { id: selection.id },
    data: { returnMovementId, returnKey, returnedAt: new Date() },
  });
  await tx.financeShipment.update({
    where: { id: id },
    data: { workflowVersion: { increment: 1 } },
  });
  await audit(tx, scope, "logistics.shipment.packaging.returned", id, {
    packagingId: packaging.id,
    returnMovementId,
    reason: input.reason,
  });
  return shipmentPackagingDetails(tx, scope, id);
}
