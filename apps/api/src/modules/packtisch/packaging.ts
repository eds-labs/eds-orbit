import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { parcelMeasures } from "../../../../../packages/schemas/src/customer-shipping.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PackDraft } from "../../../../../packages/schemas/src/packtisch.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import {
  availablePackagingPositions,
  readTrackingPolicy,
  readTrackingSlices,
} from "../inventory/contract.ts";
import {
  activePackaging,
  assertShipmentPackagingMeasures,
  resolveShippingMethodForShipment,
  viewPackaging,
} from "../logistics/contract.ts";

type Piece = PackDraft["pieces"][number];

function inspectionFingerprint(piece: Piece, packagingVersion: number | null) {
  return hash({
    pieceId: piece.id,
    packagingId: piece.packagingId,
    packagingVersion,
    dimensionsMm: piece.dimensionsMm,
    weightG: piece.weightG,
    weightSource: piece.weightSource,
    material: piece.material,
    positions: piece.positions,
  });
}

export function inspectionIsCurrent(piece: Piece) {
  return (
    !!piece.inspection &&
    piece.inspection.fingerprint ===
      inspectionFingerprint(piece, piece.inspection.packagingVersion)
  );
}

const optionalParcelMeasures = parcelMeasures.extend({
  weightGrams: parcelMeasures.shape.weightGrams.nullable(),
});

export function packPieceMeasures(piece: Piece, weightRequired = true) {
  const result = optionalParcelMeasures.safeParse({
    weightGrams: piece.weightG,
    lengthMm: piece.dimensionsMm?.[0],
    widthMm: piece.dimensionsMm?.[1],
    heightMm: piece.dimensionsMm?.[2],
  });
  if (!result.success || !piece.positions.length)
    throw Object.assign(
      new DomainError("PACKTISCH_PARCEL_INPUT_REQUIRED", 409),
      { detail: { pieceId: piece.id } },
    );
  if ((weightRequired || piece.packagingId) && result.data.weightGrams === null)
    throw Object.assign(new DomainError("SHIPPING_WEIGHT_REQUIRED", 409), {
      detail: { pieceId: piece.id },
    });
  return result.data;
}

async function currentPackaging(
  tx: DbTx,
  scope: Scope,
  piece: Piece,
  method: { methodId: string; methodRevision: number },
  expectedVersion: number | null | undefined,
) {
  const shipping = await resolveShippingMethodForShipment(
    tx,
    scope,
    method.methodId,
    method.methodRevision,
  );
  if (shipping.environment !== "manual" || shipping.labelFormat !== "pdf")
    throw new DomainError("PACKTISCH_MANUAL_PDF_REQUIRED", 409);
  const { weightGrams, ...measures } = packPieceMeasures(piece, shipping.weightRequired);
  if (!piece.packagingId) return null;
  if (weightGrams === null) throw new DomainError("SHIPPING_WEIGHT_REQUIRED", 409);
  const packaging = viewPackaging(
    await activePackaging(tx, scope, piece.packagingId),
    false,
  );
  if (packaging.version !== expectedVersion)
    throw new DomainError("PACKAGING_VERSION_CONFLICT", 409);
  if (packaging.type === "pallet")
    throw new DomainError("PACKTISCH_PARCEL_FORMAT_UNSUPPORTED", 409);
  assertShipmentPackagingMeasures(
    packaging,
    shipping.productCode ?? shipping.type,
    { ...measures, weightGrams },
  );
  return packaging;
}

export async function inspectPackPiece(
  tx: DbTx,
  scope: Scope,
  piece: Piece,
  method: { methodId: string; methodRevision: number },
  expectedVersion: number | undefined,
) {
  const packaging = await currentPackaging(
    tx,
    scope,
    piece,
    method,
    expectedVersion,
  );
  const packagingVersion = packaging?.version ?? null;
  piece.inspection = {
    fingerprint: inspectionFingerprint(piece, packagingVersion),
    packagingVersion,
  };
}

export async function requireCurrentPackInspection(
  tx: DbTx,
  scope: Scope,
  piece: Piece,
  method: { methodId: string; methodRevision: number },
) {
  if (!inspectionIsCurrent(piece))
    throw Object.assign(
      new DomainError("PACKAGING_MANUAL_REVIEW_REQUIRED", 409),
      { detail: { pieceId: piece.id } },
    );
  return currentPackaging(
    tx,
    scope,
    piece,
    method,
    piece.inspection?.packagingVersion,
  );
}

async function materialPositions(
  tx: DbTx,
  scope: Scope,
  warehouseId: string,
  articleId: string,
) {
  return (
    (
      await availablePackagingPositions(tx, scope, [articleId], warehouseId)
    ).get(articleId) ?? []
  );
}

async function materialTraces(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  itemId: string,
) {
  const policy = await readTrackingPolicy(tx, scope, articleId);
  return (await readTrackingSlices(tx, scope, itemId)).filter(
    (trace) =>
      trace.available > 0 && (!policy.expiryRequired || trace.expiresOn),
  );
}

export async function packMaterialOptions(
  tx: DbTx,
  scope: Scope,
  warehouseId: string,
  packagingId: string,
  itemId?: string,
) {
  const packaging = await activePackaging(
    tx,
    moduleScope(scope, "logistics"),
    packagingId,
  );
  const { materialArticleId } = packaging;
  if (!packaging.trackMaterial || !materialArticleId)
    throw new DomainError("NOT_FOUND", 404);
  const inventory = moduleScope(scope, "inventory");
  const positions = await materialPositions(
    tx,
    inventory,
    warehouseId,
    materialArticleId,
  );
  const selected = positions.find((position) => position.itemId === itemId);
  if (itemId && !selected) throw new DomainError("NOT_FOUND", 404);
  return {
    positions: positions.map(
      ({ itemId, available, traceRequired, locationCode }) => ({
        itemId,
        available,
        traceRequired,
        locationCode,
      }),
    ),
    traces: selected?.traceRequired
      ? (
          await materialTraces(
            tx,
            inventory,
            materialArticleId,
            selected.itemId,
          )
        ).map(({ id, serial: serialNumber, lotCode, expiresOn, available }) => ({
          traceId: id,
          serialNumber,
          lotCode,
          expiresOn,
          available,
        }))
      : [],
  };
}

export async function requirePackMaterial(
  tx: DbTx,
  scope: Scope,
  warehouseId: string,
  piece: Piece,
  packaging: Awaited<ReturnType<typeof currentPackaging>>,
  demand: Map<string, number>,
) {
  if (!packaging?.trackMaterial || !packaging.materialArticleId) {
    if (piece.material)
      throw new DomainError("PACKAGING_MATERIAL_NOT_TRACKED", 409);
    return;
  }
  if (!piece.material)
    throw new DomainError("PACKAGING_MATERIAL_POSITION_REQUIRED", 409);
  const { itemId, traceId } = piece.material;
  const inventory = moduleScope(scope, "inventory");
  const position = (
    await materialPositions(
      tx,
      inventory,
      warehouseId,
      packaging.materialArticleId,
    )
  ).find((record) => record.itemId === itemId);
  if (!position)
    throw new DomainError("PACKAGING_MATERIAL_POSITION_INVALID", 409);
  reserveMaterialDemand(demand, itemId, position.available);
  if (position.traceRequired !== !!traceId)
    throw new DomainError(
      traceId
        ? "PACKAGING_MATERIAL_TRACE_UNEXPECTED"
        : "PACKAGING_MATERIAL_TRACE_REQUIRED",
      409,
    );
  if (traceId) {
    const trace = (
      await materialTraces(tx, inventory, packaging.materialArticleId, itemId)
    ).find((entry) => entry.id === traceId);
    reserveMaterialDemand(demand, traceId, trace?.available ?? 0);
  }
}

function reserveMaterialDemand(
  demand: Map<string, number>,
  key: string,
  capacity: number,
) {
  const required = (demand.get(key) ?? 0) + 1;
  if (required > capacity)
    throw new DomainError("PACKTISCH_PACKAGING_STOCK_UNAVAILABLE", 409);
  demand.set(key, required);
}
