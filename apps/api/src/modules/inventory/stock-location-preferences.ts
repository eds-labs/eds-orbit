import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";

const scoped = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export async function activeLocation(
  tx: DbTx,
  scope: Scope,
  locationId: string,
) {
  const where = scoped(scope);
  const location = await tx.inventoryStockLocation.findFirst({
    where: { ...where, id: locationId, active: true },
  });
  const warehouse =
    location &&
    (await tx.inventoryWarehouse.findFirst({
      where: { ...where, id: location.warehouseId, active: true },
      select: { id: true },
    }));
  return warehouse ? location : null;
}

export async function fallbackLocation(tx: DbTx, scope: Scope) {
  const where = scoped(scope);
  const warehouse = await tx.inventoryWarehouse.findFirst({
    where: { ...where, isLegacy: true, active: true },
    select: { id: true },
  });
  if (!warehouse) return null;
  return tx.inventoryStockLocation.findFirst({
    where: {
      ...where,
      warehouseId: warehouse.id,
      isDefault: true,
      active: true,
    },
  });
}

export async function articleLocationSettings(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const rows = await tx.inventoryArticleStockLocation.findMany({
    where: { ...scoped(scope), articleId },
    orderBy: [{ pickRank: "asc" }, { locationId: "asc" }],
  });
  const defaultLocationId =
    rows.find((row) => row.isDefault)?.locationId ?? null;
  const effective =
    (defaultLocationId &&
      (await activeLocation(tx, scope, defaultLocationId))) ||
    (await fallbackLocation(tx, scope));
  return {
    defaultLocationId,
    effectiveDefaultLocationId: effective?.id ?? null,
    stockLocationPreferences: rows
      .filter((row) => row.pickRank !== null)
      .map(({ locationId, pickRank }) => ({ locationId, pickRank })),
  };
}

export async function requireLocation(
  tx: DbTx,
  scope: Scope,
  locationId: string,
) {
  const location = await activeLocation(tx, scope, locationId);
  if (!location) throw new DomainError("STOCK_LOCATION_UNAVAILABLE", 409);
  return location;
}

export async function validateLegacyLocation(
  tx: DbTx,
  scope: Scope,
  legacyKey: string,
) {
  const where = scoped(scope);
  const location = await tx.inventoryStockLocation.findFirst({
    where: { ...where, legacyKey },
    select: { id: true },
  });
  if (location) {
    await requireLocation(tx, scope, location.id);
    return;
  }
  // The compatibility trigger creates an exact alias when the legacy warehouse is active or absent.
  const inactiveWarehouse = await tx.inventoryWarehouse.findFirst({
    where: { ...where, isLegacy: true, active: false },
    select: { id: true },
  });
  if (inactiveWarehouse)
    throw new DomainError("STOCK_LOCATION_UNAVAILABLE", 409);
}

export async function resolvePositionLocation(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: { location: string } | { locationId: string } | { useDefault: true },
) {
  if ("location" in input) {
    // Existing callers historically address positions using their exact text alias.
    return { location: input.location, stockLocationId: undefined };
  }
  const locationId =
    "locationId" in input
      ? input.locationId
      : (await articleLocationSettings(tx, scope, articleId))
          .effectiveDefaultLocationId;
  if (!locationId) throw new DomainError("STOCK_LOCATION_UNAVAILABLE", 409);
  const location = await requireLocation(tx, scope, locationId);
  return { location: location.legacyKey, stockLocationId: location.id };
}

export async function setArticleDefault(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  locationId: string | null,
) {
  const where = { ...scoped(scope), articleId };
  if (locationId) await requireLocation(tx, scope, locationId);
  const previous = await tx.inventoryArticleStockLocation.findFirst({
    where: { ...where, isDefault: true },
  });
  if ((previous?.locationId ?? null) === locationId) return;
  await tx.inventoryArticleStockLocation.updateMany({
    where: { ...where, isDefault: true, pickRank: { not: null } },
    data: { isDefault: false },
  });
  await tx.inventoryArticleStockLocation.deleteMany({
    where: { ...where, isDefault: true, pickRank: null },
  });
  if (locationId)
    await tx.inventoryArticleStockLocation.upsert({
      where: {
        workspaceId_projectId_articleId_locationId: { ...where, locationId },
      },
      create: { ...where, locationId, isDefault: true },
      update: { isDefault: true },
    });
  await audit(
    tx,
    scope,
    "inventory.article.default_stock_location",
    articleId,
    { locationId },
  );
}

export async function setArticlePickRank(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  locationId: string,
  pickRank: number | null,
) {
  const where = { ...scoped(scope), articleId, locationId };
  if (pickRank !== null) await requireLocation(tx, scope, locationId);
  const previous = await tx.inventoryArticleStockLocation.findFirst({ where });
  if (!previous && pickRank === null) return;
  if ((previous?.pickRank ?? null) === pickRank) return;
  if (pickRank === null && !previous?.isDefault) {
    await tx.inventoryArticleStockLocation.deleteMany({ where });
  } else {
    await tx.inventoryArticleStockLocation.upsert({
      where: { workspaceId_projectId_articleId_locationId: where },
      create: { ...where, pickRank },
      update: { pickRank },
    });
  }
  await audit(
    tx,
    scope,
    "inventory.article.stock_location_preference",
    articleId,
    { locationId, pickRank },
  );
}
