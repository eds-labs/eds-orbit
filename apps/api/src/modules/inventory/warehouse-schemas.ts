import { z } from "zod";

export const warehouseId = z.uuid().transform((value) => value.toLowerCase());
const string = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\0]+$/);
const code = string(80);
const name = string(160);
const version = z.int().positive();
const capacity = z.number().positive().max(1e9).multipleOf(0.000001).nullable();
const warehouseType = z.enum([
  "standard",
  "external",
  "fba",
  "dropship",
  "returns",
]);
const zone = z.enum([
  "receiving",
  "shipping",
  "picking",
  "quarantine",
  "storage",
]);

const warehouseFields = {
  code,
  name,
  address: string(1000).nullable(),
  siteLabel: name.nullable(),
  type: warehouseType,
  active: z.boolean(),
};
const locationFields = {
  code,
  name,
  parentId: warehouseId.nullable(),
  zone: zone.nullable(),
  barcode: string(120).nullable(),
  volumeLitres: capacity,
  maxWeightKg: capacity,
  active: z.boolean(),
  saleEnabled: z.boolean(),
  reservationEnabled: z.boolean(),
};
export const warehouseCreate = z.strictObject({
  code,
  name,
  address: warehouseFields.address.default(null),
  siteLabel: warehouseFields.siteLabel.default(null),
  type: warehouseType.default("standard"),
  active: z.boolean().default(true),
  id: warehouseId.optional(),
});
export const warehousePatch = z
  .strictObject(warehouseFields)
  .partial()
  .extend({ version });
export const locationCreate = z.strictObject({
  code,
  name,
  parentId: locationFields.parentId.default(null),
  zone: locationFields.zone.default(null),
  barcode: locationFields.barcode.default(null),
  volumeLitres: capacity.default(null),
  maxWeightKg: capacity.default(null),
  active: z.boolean().default(true),
  saleEnabled: z.boolean().default(true),
  reservationEnabled: z.boolean().default(true),
  id: warehouseId.optional(),
});
export const locationPatch = z
  .strictObject(locationFields)
  .partial()
  .extend({ version });
export const defaultLocationInput = z.strictObject({
  locationId: warehouseId.nullable(),
});
export const warehouseDefaultInput = defaultLocationInput.extend({
  version: version.optional(),
});
export const locationPreferenceInput = z.strictObject({
  locationId: warehouseId,
  pickRank: z.int().min(1).max(1_000_000).nullable(),
});
export const initializeWarehouseInput = z.strictObject({});

export const articleLocationSettingsView = z.strictObject({
  defaultLocationId: z.uuid().nullable(),
  effectiveDefaultLocationId: z.uuid().nullable(),
  stockLocationPreferences: z.array(
    z.strictObject({
      locationId: z.uuid(),
      pickRank: z.int().positive(),
    }),
  ),
});
export const warehouseConfiguration = z.object({
  warehouses: z.array(
    z.object({
      id: z.uuid(),
      ...warehouseFields,
      defaultLocationId: z.uuid().nullable(),
      version,
    }),
  ),
  locations: z.array(
    z.object({
      id: z.uuid(),
      warehouseId: z.uuid(),
      ...locationFields,
      parentId: z.uuid().nullable(),
      version,
      legacyKey: z.string(),
      occupiedPositions: z.int().nonnegative(),
      physicallyOccupied: z.boolean(),
    }),
  ),
  defaultWarehouseId: z.uuid().nullable(),
  aliasWarnings: z.array(
    z.object({
      kind: z.enum(["blank", "collision"]),
      locationIds: z.array(z.uuid()),
    }),
  ),
  canWrite: z.boolean(),
});
export type WarehouseCreate = z.infer<typeof warehouseCreate>;
export type WarehousePatch = z.infer<typeof warehousePatch>;
export type LocationCreate = z.infer<typeof locationCreate>;
export type LocationPatch = z.infer<typeof locationPatch>;
