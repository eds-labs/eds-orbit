import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ProductOperationInput } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { DomainError, hash } from "../../shared.ts";
import { commercialArticleLifecycles } from "./article-policy.ts";
import { assertProductOperation } from "./regulatory-operations.ts";
import {
  appendPhysicalStockMovement,
  requireInventoryAccess,
} from "./service.ts";
import { readTrackingAvailability } from "./stock-balances.ts";
import { activeLocation } from "./stock-location-preferences.ts";
import { postTrackedMovement } from "./tracked-movements.ts";
import {
  readTrackingSlices,
  packagingMaterialMovementPrefix,
} from "./tracking-policy.ts";
import { articleUnits, effectiveBaseUnit, readUnit } from "./units.ts";

type MaterialPosition = {
  itemId: string;
  available: number;
  traceRequired: boolean;
  locationCode: string;
  warehouseCode: string;
};
type Operation = { shipmentId: string; articleId: string; itemId: string };
type Consumption = Operation & {
  traceId?: string;
  destinationCountry?: ProductOperationInput["destinationCountry"];
  shipment?: ProductOperationInput["shipment"];
};
type Return = Operation & { movementId: string };
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const consumptionKey = (shipmentId: string) =>
  packagingMaterialMovementPrefix + "consume:" + shipmentId;

async function materialArticle(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  tracked: boolean,
) {
  const article = await tx.inventoryArticle.findFirst({
    where: {
      ...tenant(scope),
      id: articleId,
      articleType: "packaging",
      stockMode: tracked ? "tracked" : "none",
      lifecycle: { in: [...commercialArticleLifecycles] },
    },
    select: { id: true, baseUnitCode: true, unit: true, trackingMode: true },
  });
  const baseUnit = article && effectiveBaseUnit(article);
  if (!article || !baseUnit)
    throw new DomainError("PACKAGING_MATERIAL_INVALID", 409);
  const { dimension } = await readUnit(tx, scope, baseUnit);
  if (dimension !== "count" && dimension !== "package")
    throw new DomainError("PACKAGING_MATERIAL_UNIT_INVALID", 409);
  return { ...article, baseUnit };
}

export async function validatePackagingMaterial(
  tx: DbTx,
  scope: Scope,
  articleId: string | null,
  tracked: boolean,
) {
  if (!articleId && !tracked) return;
  await requireInventoryAccess(tx, scope);
  if (!articleId) throw new DomainError("PACKAGING_MATERIAL_REQUIRED", 409);
  await materialArticle(tx, scope, articleId, tracked);
}

export async function validatePackagingPreferenceUnit(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  unitCode: string,
) {
  await requireInventoryAccess(tx, scope, true);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...tenant(scope), id: articleId, lifecycle: { not: "archived" } },
    select: { baseUnitCode: true, unit: true },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  if (effectiveBaseUnit(article) === unitCode) return;
  const units = await articleUnits(tx, scope, articleId);
  if (
    !units.some(
      (unit) =>
        unit.unitCode === unitCode &&
        (unit.roles.includes("packaging") || unit.roles.includes("sale")),
    )
  )
    throw new DomainError("PACKAGING_PREFERENCE_UNIT_INVALID", 409);
}

export async function availablePackagingPositions(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
): Promise<Map<string, MaterialPosition[]>> {
  const available = new Map<string, MaterialPosition[]>();
  if (!articleIds.length) return available;
  await requireInventoryAccess(tx, scope);
  const where = tenant(scope);
  const materials = await tx.inventoryArticle.findMany({
    where: {
      ...where,
      id: { in: [...articleIds] },
      articleType: "packaging",
      stockMode: "tracked",
      lifecycle: { in: [...commercialArticleLifecycles] },
    },
    select: { id: true, unit: true, trackingMode: true, baseUnitCode: true },
  });
  if (!materials.length) return available;
  const materialById = new Map(
    materials.map((article) => [article.id, article]),
  );
  const positions = await tx.financeStockItem.findMany({
    where: {
      ...where,
      articleId: { in: [...materialById.keys()] },
      onHand: { gt: 0 },
    },
    select: {
      id: true,
      articleId: true,
      unit: true,
      stockLocationId: true,
      onHand: true,
      reserved: true,
      blocked: true,
    },
    orderBy: { id: "asc" },
  });
  const locationIds = positions.flatMap(({ stockLocationId }) =>
    stockLocationId ? [stockLocationId] : [],
  );
  if (!locationIds.length) return available;
  const locations = await tx.inventoryStockLocation.findMany({
    where: {
      ...where,
      id: { in: locationIds },
      active: true,
      OR: [{ zone: null }, { zone: { not: "quarantine" } }],
    },
    select: { id: true, warehouseId: true, code: true },
  });
  const warehouses = await tx.inventoryWarehouse.findMany({
    where: {
      ...where,
      id: { in: locations.map(({ warehouseId }) => warehouseId) },
      active: true,
      type: "standard",
    },
    select: { id: true, code: true },
  });
  const standardWarehouses = new Map(
    warehouses.map(({ id, code }) => [id, code]),
  );
  const usableLocations = new Map(
    locations.map((location) => [location.id, location]),
  );
  const units = new Map<string, boolean>();
  const slices = await readTrackingAvailability(tx, scope, positions);
  for (const position of positions) {
    if (!position.stockLocationId) continue;
    const location = usableLocations.get(position.stockLocationId);
    if (!location) continue;
    const warehouseCode = standardWarehouses.get(location.warehouseId);
    if (!warehouseCode) continue;
    const article = materialById.get(position.articleId)!;
    const unitCode = effectiveBaseUnit(article);
    if (!unitCode || article.unit !== position.unit) continue;
    if (!units.has(unitCode)) {
      const { dimension } = await readUnit(tx, scope, unitCode);
      units.set(unitCode, dimension === "count" || dimension === "package");
    }
    if (!units.get(unitCode)) continue;
    const traceRequired = article.trackingMode !== "none";
    const free = position.onHand - position.reserved - position.blocked;
    const quantity = traceRequired
      ? Math.min(free, slices.get(position.id)?.available ?? 0)
      : free;
    if (quantity <= 0) continue;
    const rows = available.get(position.articleId) ?? [];
    rows.push({
      itemId: position.id,
      available: quantity,
      traceRequired,
      warehouseCode,
      locationCode: location.code,
    });
    available.set(position.articleId, rows);
  }
  return available;
}

async function materialPosition(
  tx: DbTx,
  scope: Scope,
  { articleId, itemId }: Operation,
) {
  const article = await materialArticle(tx, scope, articleId, true);
  const where = tenant(scope);
  const position = await tx.financeStockItem.findFirst({
    where: { ...where, id: itemId, articleId, unit: article.unit },
  });
  if (!position?.stockLocationId)
    throw new DomainError("PACKAGING_MATERIAL_POSITION_INVALID", 409);
  const location = await activeLocation(tx, scope, position.stockLocationId);
  const warehouse =
    location &&
    location.zone !== "quarantine" &&
    (await tx.inventoryWarehouse.findFirst({
      where: {
        ...where,
        id: location.warehouseId,
        active: true,
        type: "standard",
      },
      select: { id: true },
    }));
  if (!warehouse)
    throw new DomainError("PACKAGING_MATERIAL_POSITION_INVALID", 409);
  return { article, position };
}

async function priorMovement(
  tx: DbTx,
  scope: Scope,
  externalKey: string,
  itemId: string,
  requestHash: string,
) {
  const previous = await tx.financeStockMovement.findFirst({
    where: { ...tenant(scope), externalKey },
  });
  if (
    previous &&
    (previous.itemId !== itemId || previous.requestHash !== requestHash)
  )
    throw new DomainError("RETRY_CONFLICT", 409);
  return previous ? { movementId: previous.id } : null;
}

/** Logistics has confirmed the exact material and parcel inside the project transaction. */
export async function consumePackagingMaterial(
  tx: DbTx,
  scope: Scope,
  input: Consumption,
) {
  await requireInventoryAccess(tx, scope, true);
  const { itemId, shipmentId, articleId, traceId } = input;
  const identity = {
    externalKey: consumptionKey(shipmentId),
    requestHash: hash(input),
  };
  const existing = await priorMovement(
    tx,
    scope,
    identity.externalKey,
    itemId,
    identity.requestHash,
  );
  if (existing) return existing;
  const { article, position } = await materialPosition(tx, scope, input);
  const tracked = article.trackingMode !== "none";
  if (tracked !== Boolean(traceId))
    throw new DomainError(
      tracked
        ? "PACKAGING_MATERIAL_TRACE_REQUIRED"
        : "PACKAGING_MATERIAL_TRACE_UNEXPECTED",
      422,
    );
  const dispatch = {
    destinationCountry: input.destinationCountry ?? null,
    shipment: input.shipment,
    reference: { kind: "shipment_packaging", id: shipmentId },
  };
  if (tracked) {
    const { movementId } = await postTrackedMovement(
      tx,
      scope,
      itemId,
      {
        kind: "withdrawal",
        quantity: 1,
        traceId,
        externalKey: identity.externalKey,
        reason: shipmentId,
      },
      { ...identity, dispatch },
    );
    return { movementId };
  }
  await assertProductOperation(tx, scope, {
    ...dispatch,
    action: "dispatch",
    items: [{ articleId, quantity: "1", unit: article.baseUnit }],
  });
  const movement = await appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      ...identity,
      id: ids(scope).id,
      kind: "withdrawal",
      delta: -1,
      reason: shipmentId,
    },
    "inventory.packaging.consumed",
  );
  return { movementId: movement.id };
}

/** Logistics has verified the original consumption and confirmed physical recovery for reuse. */
export async function returnPackagingMaterial(
  tx: DbTx,
  scope: Scope,
  input: Return,
) {
  await requireInventoryAccess(tx, scope, true);
  const { shipmentId, articleId, itemId, movementId } = input;
  const externalKey = packagingMaterialMovementPrefix + "return:" + shipmentId;
  const identity = { externalKey, requestHash: hash(input) };
  const existing = await priorMovement(
    tx,
    scope,
    externalKey,
    itemId,
    identity.requestHash,
  );
  if (existing) return existing;
  const original = await tx.financeStockMovement.findFirst({
    where: {
      ...tenant(scope),
      id: movementId,
      itemId,
      kind: "withdrawal",
      delta: -1,
      reason: shipmentId,
      externalKey: consumptionKey(shipmentId),
    },
    select: { id: true },
  });
  if (!original)
    throw new DomainError("PACKAGING_MATERIAL_ORIGIN_INVALID", 409);
  const { article, position } = await materialPosition(tx, scope, input);
  const allocation = await tx.inventoryStockTraceMovement.findFirst({
    where: { ...tenant(scope), itemId, movementId, delta: -1 },
    select: { traceId: true },
  });
  if (Boolean(allocation) !== (article.trackingMode !== "none"))
    throw new DomainError("PACKAGING_MATERIAL_TRACE_CHANGED", 409);
  if (allocation) {
    const { traceId } = allocation;
    const trace = (await readTrackingSlices(tx, scope, itemId)).find(
      ({ id }) => id === traceId,
    );
    if (!trace || trace.expired)
      throw new DomainError("PACKAGING_MATERIAL_TRACE_UNUSABLE", 409);
    const inspectionKey =
      packagingMaterialMovementPrefix + "inspection:" + shipmentId;
    const inspection = await postTrackedMovement(
      tx,
      scope,
      itemId,
      {
        kind: "return",
        quantity: 1,
        traceId,
        originMovementId: movementId,
        externalKey: inspectionKey,
        reason: shipmentId,
      },
      { externalKey: inspectionKey, requestHash: identity.requestHash },
    );
    const restock = await postTrackedMovement(
      tx,
      scope,
      itemId,
      {
        kind: "inspection_restock",
        quantity: 1,
        traceId,
        originMovementId: inspection.movementId,
        externalKey,
        reason: shipmentId,
      },
      identity,
    );
    return { movementId: restock.movementId };
  }
  const movement = await appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      ...identity,
      kind: "return",
      delta: 1,
      reason: shipmentId,
    },
    "inventory.packaging.returned",
  );
  return { movementId: movement.id };
}
