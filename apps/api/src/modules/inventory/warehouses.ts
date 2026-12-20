import { assertNoOpenStockTransit } from "./stock-transit-guard.ts";
import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError } from "../../shared.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { WRITE } from "./permissions.ts";
import { inventoryActor } from "./service.ts";
import type {
  LocationCreate,
  LocationPatch,
  WarehouseCreate,
  WarehousePatch,
} from "./warehouse-schemas.ts";

const scoped = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const conflict = (code: string): never => {
  throw new DomainError(code, 409);
};
function found<T>(row: T | null): T {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}
const occupied = {
  OR: [
    { onHand: { not: 0 } },
    { reserved: { not: 0 } },
    { inspectionOnHand: { not: 0 } },
  ],
} satisfies Prisma.FinanceStockItemWhereInput;
const decimal = (value: number | null | undefined) =>
  value == null ? value : new Prisma.Decimal(value).mul(1000);
const addressValue = (address: string | null | undefined) =>
  address === null ? Prisma.DbNull : address;

function legacyAliasWarnings(locations: { id: string; legacyKey: string }[]) {
  const aliases = new Map<string, string[]>();
  for (const { id, legacyKey } of locations) {
    if (legacyKey === `bin:${id}`) continue;
    const canonical = legacyKey.trim().toLowerCase();
    const matches = aliases.get(canonical) ?? [];
    matches.push(id);
    aliases.set(canonical, matches);
  }
  return [...aliases].flatMap(([alias, locationIds]) =>
    alias === "" || locationIds.length > 1
      ? [{ kind: alias === "" ? "blank" : "collision", locationIds }]
      : [],
  );
}

export async function listWarehouses(tx: DbTx, scope: Scope) {
  const where = scoped(scope);
  const warehouses = await tx.inventoryWarehouse.findMany({
    where,
    orderBy: [{ code: "asc" }, { id: "asc" }],
  });
  const locations = await tx.inventoryStockLocation.findMany({
    where,
    orderBy: [{ code: "asc" }, { id: "asc" }],
  });
  const balances = await tx.financeStockItem.groupBy({
    where: { ...where, ...occupied, stockLocationId: { not: null } },
    by: ["stockLocationId"],
    _count: { _all: true },
  });
  const occupancy = new Map(
    balances.map((row) => [row.stockLocationId, row._count._all]),
  );
  const defaults = new Map(
    locations
      .filter((row) => row.isDefault)
      .map((row) => [row.warehouseId, row.id]),
  );
  return {
    warehouses: warehouses.map(
      ({ id, code, name, address, siteLabel, type, active, version }) => ({
        id,
        code,
        name,
        address: typeof address === "string" ? address : null,
        siteLabel,
        type,
        active,
        version,
        defaultLocationId: defaults.get(id) ?? null,
      }),
    ),
    locations: locations.map((row) => ({
      id: row.id,
      warehouseId: row.warehouseId,
      parentId: row.parentId,
      code: row.code,
      name: row.name,
      zone: row.zone,
      barcode: row.barcode,
      active: row.active,
      saleEnabled: row.salesEnabled,
      reservationEnabled: row.reservationEnabled,
      version: row.version,
      legacyKey: row.legacyKey,
      volumeLitres: row.capacityVolumeCm3?.div(1000).toNumber() ?? null,
      maxWeightKg: row.capacityWeightG?.div(1000).toNumber() ?? null,
      occupiedPositions: occupancy.get(row.id) ?? 0,
      physicallyOccupied: occupancy.has(row.id),
    })),
    defaultWarehouseId: warehouses.find((row) => row.isLegacy)?.id ?? null,
    aliasWarnings: legacyAliasWarnings(locations),
    canWrite: can(await inventoryActor(tx, scope), WRITE),
  };
}

async function ensureWarehouseCode(
  tx: DbTx,
  scope: Scope,
  code: string,
  except?: string,
) {
  if (
    code === "STANDARD" ||
    (await tx.inventoryWarehouse.findFirst({
      where: { ...scoped(scope), code, ...(except && { id: { not: except } }) },
      select: { id: true },
    }))
  )
    conflict("WAREHOUSE_CODE_CONFLICT");
}

export async function createWarehouse(
  tx: DbTx,
  scope: Scope,
  input: WarehouseCreate,
) {
  const { id, address, ...data } = input;
  if (id) {
    const previous = await tx.inventoryWarehouse.findFirst({
      where: { ...scoped(scope), id },
    });
    if (previous) {
      if (
        previous.isLegacy ||
        previous.code !== data.code ||
        previous.name !== data.name ||
        previous.address !== address ||
        previous.siteLabel !== data.siteLabel ||
        previous.type !== data.type ||
        previous.active !== data.active
      )
        conflict("RETRY_CONFLICT");
      return;
    }
  }
  await ensureWarehouseCode(tx, scope, data.code);
  const saved = await tx.inventoryWarehouse.create({
    data: {
      ...ids(scope),
      ...data,
      id: id ?? randomUUID(),
      address: addressValue(address),
    },
  });
  await audit(tx, scope, "inventory.warehouse.created", saved.id, {
    code: saved.code,
  });
}

export async function updateWarehouse(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: WarehousePatch,
) {
  const where = { ...scoped(scope), id };
  const existing = found(await tx.inventoryWarehouse.findFirst({ where }));
  const { version, address, ...data } = input;
  if (version !== existing.version) conflict("VERSION_CONFLICT");
  if (data.code !== undefined && data.code !== existing.code) {
    if (existing.isLegacy) conflict("WAREHOUSE_CODE_CONFLICT");
    await ensureWarehouseCode(tx, scope, data.code, id);
  }
  if ((data.active === false && existing.active) || (data.type && data.type !== existing.type)) {
    const locations = await tx.inventoryStockLocation.findMany({
      where: { ...scoped(scope), warehouseId: id },
      select: { id: true },
    });
    const positions = await tx.financeStockItem.findMany({
      where: { ...scoped(scope), stockLocationId: { in: locations.map(({ id }) => id) } },
      select: { id: true },
    });
    if (positions.length)
      await assertNoOpenStockTransit(tx, scope, { positionIds: positions.map(({ id }) => id) });
    if (
      data.active === false && existing.active &&
      await tx.financeStockItem.findFirst({
        where: {
          ...scoped(scope),
          ...occupied,
          stockLocationId: { in: locations.map((row) => row.id) },
        },
        select: { id: true },
      })
    )
      conflict("WAREHOUSE_OCCUPIED");
  }
  await tx.inventoryWarehouse.update({
    where,
    data: {
      ...data,
      address: addressValue(address),
      version: { increment: 1 },
    },
  });
  await audit(tx, scope, "inventory.warehouse.updated", id, {
    version: version + 1,
  });
}

async function validateLocation(
  tx: DbTx,
  scope: Scope,
  warehouseId: string,
  fields: Pick<LocationPatch, "code" | "barcode" | "parentId">,
  except?: string,
) {
  const where = { ...scoped(scope), ...(except && { id: { not: except } }) };
  if (
    fields.code !== undefined &&
    (await tx.inventoryStockLocation.findFirst({
      where: { ...where, warehouseId, code: fields.code },
      select: { id: true },
    }))
  )
    conflict("STOCK_LOCATION_CODE_CONFLICT");
  if (
    fields.barcode &&
    (await tx.inventoryStockLocation.findFirst({
      where: { ...where, barcode: fields.barcode },
      select: { id: true },
    }))
  )
    conflict("STOCK_LOCATION_BARCODE_CONFLICT");
  let next = fields.parentId;
  const seen = new Set(except ? [except] : []);
  while (next) {
    if (seen.has(next)) conflict("STOCK_LOCATION_CYCLE");
    seen.add(next);
    const parent = found(
      await tx.inventoryStockLocation.findFirst({
        where: { ...scoped(scope), warehouseId, id: next },
        select: { parentId: true },
      }),
    );
    next = parent.parentId;
  }
}
function locationData(input: Omit<LocationPatch, "version">) {
  const { saleEnabled, volumeLitres, maxWeightKg, ...fields } = input;
  return {
    ...fields,
    salesEnabled: saleEnabled,
    capacityVolumeCm3: decimal(volumeLitres),
    capacityWeightG: decimal(maxWeightKg),
  };
}

export async function createLocation(
  tx: DbTx,
  scope: Scope,
  warehouseId: string,
  input: LocationCreate,
) {
  const where = scoped(scope);
  found(
    await tx.inventoryWarehouse.findFirst({
      where: { ...where, id: warehouseId },
    }),
  );
  const { id = randomUUID(), ...fields } = input;
  const previous = await tx.inventoryStockLocation.findFirst({
    where: { ...where, id },
  });
  if (previous) {
    if (
      previous.warehouseId !== warehouseId ||
      previous.code !== fields.code ||
      previous.name !== fields.name ||
      previous.parentId !== fields.parentId ||
      previous.zone !== fields.zone ||
      previous.barcode !== fields.barcode ||
      previous.active !== fields.active ||
      previous.salesEnabled !== fields.saleEnabled ||
      previous.reservationEnabled !== fields.reservationEnabled ||
      (previous.capacityVolumeCm3?.div(1000).toNumber() ?? null) !==
        fields.volumeLitres ||
      (previous.capacityWeightG?.div(1000).toNumber() ?? null) !==
        fields.maxWeightKg
    )
      conflict("RETRY_CONFLICT");
    return;
  }
  await validateLocation(tx, scope, warehouseId, fields, id);
  await tx.inventoryStockLocation.create({
    data: {
      ...ids(scope),
      id,
      warehouseId,
      legacyKey: `bin:${id}`,
      ...locationData(fields),
      code: fields.code,
      name: fields.name,
    },
  });
  await audit(tx, scope, "inventory.stock_location.created", id, {
    warehouseId,
  });
}

export async function updateLocation(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: LocationPatch,
) {
  const where = { ...scoped(scope), id };
  const existing = found(await tx.inventoryStockLocation.findFirst({ where }));
  const { version, ...fields } = input;
  if (existing.version !== version) conflict("VERSION_CONFLICT");
  await validateLocation(tx, scope, existing.warehouseId, fields, id);
  const disabling = fields.active === false && existing.active;
  if (disabling || (fields.zone === "quarantine" && existing.zone !== "quarantine")) {
    const positions = await tx.financeStockItem.findMany({
      where: { ...scoped(scope), stockLocationId: id }, select: { id: true },
    });
    if (positions.length)
      await assertNoOpenStockTransit(tx, scope, { positionIds: positions.map(({ id }) => id) });
  }
  const disablingReservation =
    (fields.zone === "quarantine" && existing.zone !== "quarantine") ||
    (fields.reservationEnabled === false && existing.reservationEnabled) ||
    (fields.saleEnabled === false && existing.salesEnabled);
  if (
    (disabling || disablingReservation) &&
    (await tx.financeStockItem.findFirst({
      where: {
        ...scoped(scope),
        stockLocationId: id,
        ...(disabling ? occupied : { reserved: { not: 0 } }),
      },
      select: { id: true },
    }))
  )
    conflict("STOCK_LOCATION_OCCUPIED");
  await tx.inventoryStockLocation.update({
    where,
    data: { ...locationData(fields), version: { increment: 1 } },
  });
  await audit(tx, scope, "inventory.stock_location.updated", id, {
    version: version + 1,
  });
}

export async function setWarehouseDefault(
  tx: DbTx,
  scope: Scope,
  warehouseId: string,
  locationId: string | null,
  expectedVersion?: number,
) {
  const where = { ...scoped(scope), warehouseId };
  const warehouse = found(
    await tx.inventoryWarehouse.findFirst({
      where: { ...scoped(scope), id: warehouseId },
    }),
  );
  const current = await tx.inventoryStockLocation.findFirst({
    where: { ...where, isDefault: true },
  });
  if ((current?.id ?? null) === locationId) return;
  if (expectedVersion !== undefined && expectedVersion !== warehouse.version)
    conflict("VERSION_CONFLICT");
  if (locationId) {
    const location = found(
      await tx.inventoryStockLocation.findFirst({
        where: { ...where, id: locationId },
      }),
    );
    if (!warehouse.active || !location.active)
      conflict("STOCK_LOCATION_UNAVAILABLE");
  }
  if (current)
    await tx.inventoryStockLocation.update({
      where: { ...where, id: current.id },
      data: { isDefault: false, version: { increment: 1 } },
    });
  if (locationId)
    await tx.inventoryStockLocation.update({
      where: { ...where, id: locationId },
      data: { isDefault: true, version: { increment: 1 } },
    });
  await tx.inventoryWarehouse.update({
    where: { ...scoped(scope), id: warehouseId },
    data: { version: { increment: 1 } },
  });
  await audit(tx, scope, "inventory.warehouse.default_location", warehouseId, {
    locationId,
  });
}

export async function initializeWarehouse(tx: DbTx, scope: Scope) {
  const where = scoped(scope);
  const warehouse =
    (await tx.inventoryWarehouse.findFirst({
      where: { ...where, isLegacy: true },
    })) ??
    (await tx.inventoryWarehouse.create({
      data: {
        ...ids(scope),
        code: "STANDARD",
        name: "Standard",
        type: "standard",
        isLegacy: true,
      },
    }));
  if (!warehouse.active) conflict("STOCK_LOCATION_UNAVAILABLE");
  if (
    await tx.inventoryStockLocation.findFirst({
      where: { ...where, warehouseId: warehouse.id, isDefault: true },
      select: { id: true },
    })
  )
    return;
  const defaultBin = await tx.inventoryStockLocation.findFirst({
    where: { ...where, warehouseId: warehouse.id, code: "DEFAULT" },
  });
  const id = defaultBin?.id ?? randomUUID();
  if (!defaultBin)
    await createLocation(tx, scope, warehouse.id, {
      id,
      code: "DEFAULT",
      name: "Default",
      parentId: null,
      zone: "storage",
      barcode: null,
      volumeLitres: null,
      maxWeightKg: null,
      active: true,
      saleEnabled: true,
      reservationEnabled: true,
    });
  await setWarehouseDefault(tx, scope, warehouse.id, id);
}
