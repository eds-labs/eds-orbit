import { z } from "zod";
import { purchasePriceUnit } from "./purchasing.ts";

export const supplierStockDefaultMaxAgeMinutes = 1440;
export const supplierStockRowLimit = 250;

const uuid = z.uuid().toLowerCase();
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,12}(?:\.\d{1,6})?$/);
const observationTime = z.iso.datetime({ offset: true }).refine((value) => {
  const timestamp = new Date(value);
  return timestamp.getUTCFullYear() >= 1 && !/\.\d{4}/.test(value);
}, "Timestamp must use millisecond precision or lower");

const stockInputRow = z.strictObject({
  sourceId: uuid,
  quantity,
  unitCode: purchasePriceUnit.shape.unitCode,
});

export const recordSupplierStockInput = z.strictObject({
  requestId: uuid,
  observedAt: observationTime,
  rows: z
    .array(stockInputRow)
    .min(1)
    .max(supplierStockRowLimit)
    .refine(
      (rows) =>
        new Set(rows.map(({ sourceId }) => sourceId)).size === rows.length,
      "Supplier sources must be unique within the observation batch",
    ),
});

export const supplierStockPolicy = z.strictObject({
  maxAgeMinutes: z.int().min(1).max(10_080),
});

export const supplierStockReceipt = z.strictObject({
  id: uuid,
  requestId: uuid,
  observedAt: z.iso.datetime(),
  recordedAt: z.iso.datetime(),
  rows: z
    .array(
      z.strictObject({
        sourceId: uuid,
        status: z.enum(["recorded", "unchanged", "outdated"]),
        observationId: uuid,
      }),
    )
    .min(1)
    .max(supplierStockRowLimit),
});

export const supplierStockQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const observation = z.strictObject({
  id: uuid,
  quantity,
  unitCode: purchasePriceUnit.shape.unitCode,
  observedAt: z.iso.datetime(),
  recordedAt: z.iso.datetime(),
  freshUntil: z.iso.datetime(),
  ageSeconds: z.int().nonnegative(),
});

const item = z.strictObject({
  sourceId: uuid,
  supplierSku: z.string(),
  active: z.boolean(),
  status: z.enum(["fresh", "stale", "missing"]),
  observation: observation.nullable(),
});

export const supplierStockPage = supplierStockPolicy.extend({
  items: z.array(item),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
  asOf: z.iso.datetime(),
});

export type RecordSupplierStock = z.output<typeof recordSupplierStockInput>;
export type SupplierStockPolicy = z.output<typeof supplierStockPolicy>;
export type SupplierStockReceipt = z.output<typeof supplierStockReceipt>;
export type SupplierStockQuery = z.output<typeof supplierStockQuery>;
export type SupplierStockPage = z.output<typeof supplierStockPage>;
