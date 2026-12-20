import { patch, post, put } from "@/lib/api";
import { articlePath } from "./api";

export const warehouseTypes = [
  "standard",
  "external",
  "fba",
  "dropship",
  "returns",
] as const;
export const locationZones = [
  "storage",
  "receiving",
  "shipping",
  "picking",
  "quarantine",
] as const;
export type WarehouseFields = {
  code: string;
  name: string;
  address: string | null;
  siteLabel: string | null;
  type: (typeof warehouseTypes)[number];
  active: boolean;
};
export type LocationFields = {
  code: string;
  name: string;
  parentId: string | null;
  zone: (typeof locationZones)[number] | null;
  barcode: string | null;
  volumeLitres: number | null;
  maxWeightKg: number | null;
  active: boolean;
  saleEnabled: boolean;
  reservationEnabled: boolean;
};
export type Warehouse = WarehouseFields & {
  id: string;
  version: number;
  defaultLocationId: string | null;
};
export type StockLocation = LocationFields & {
  id: string;
  version: number;
  warehouseId: string;
  legacyKey: string;
  occupiedPositions: number;
  physicallyOccupied: boolean;
};
export type WarehouseCatalog = {
  warehouses: Warehouse[];
  locations: StockLocation[];
  defaultWarehouseId: string | null;
  canWrite: boolean;
  aliasWarnings: { kind: "blank" | "collision"; locationIds: string[] }[];
};

export const warehousesPath = (base: string) => `${base}/warehouses`;
const warehousePath = (base: string, id: string) =>
  `${warehousesPath(base)}/${encodeURIComponent(id)}`;
export const initializeWarehouse = (base: string) =>
  post<WarehouseCatalog>(`${warehousesPath(base)}/initialize`, {});

export function saveWarehouse(
  base: string,
  fields: WarehouseFields,
  id: string,
  version?: number,
) {
  return version === undefined
    ? post<WarehouseCatalog>(warehousesPath(base), { id, ...fields })
    : patch<WarehouseCatalog>(warehousePath(base, id), { version, ...fields });
}
export function saveStockLocation(
  base: string,
  warehouseId: string,
  fields: LocationFields,
  id: string,
  version?: number,
) {
  return version === undefined
    ? post<WarehouseCatalog>(`${warehousePath(base, warehouseId)}/locations`, {
        id,
        ...fields,
      })
    : patch<WarehouseCatalog>(`${base}/locations/${encodeURIComponent(id)}`, {
        version,
        ...fields,
      });
}
export const saveWarehouseDefault = (
  base: string,
  warehouse: Warehouse,
  locationId: string | null,
) =>
  put<WarehouseCatalog>(
    `${warehousePath(base, warehouse.id)}/default-location`,
    { locationId, version: warehouse.version },
  );
export const saveArticleDefault = <T>(
  base: string,
  articleId: string,
  locationId: string | null,
) => put<T>(`${articlePath(base, articleId)}/default-location`, { locationId });
export const saveArticlePickRank = <T>(
  base: string,
  articleId: string,
  locationId: string,
  pickRank: number | null,
) =>
  put<T>(`${articlePath(base, articleId)}/stock-location-preference`, {
    locationId,
    pickRank,
  });

export function locationLabel(
  location: StockLocation,
  catalog: WarehouseCatalog,
) {
  const warehouse = catalog.warehouses.find(
    ({ id }) => id === location.warehouseId,
  );
  return [warehouse?.name, `${location.code} · ${location.name}`]
    .filter(Boolean)
    .join(" / ");
}

export function stockPositionLocationLabel(
  position: { location: string; locationId?: string | null },
  catalog: WarehouseCatalog | null,
) {
  if (
    !catalog ||
    !position.locationId ||
    position.location !== `bin:${position.locationId}`
  )
    return position.location;
  const location = catalog.locations.find(
    ({ id }) => id === position.locationId,
  );
  return location ? locationLabel(location, catalog) : position.location;
}
