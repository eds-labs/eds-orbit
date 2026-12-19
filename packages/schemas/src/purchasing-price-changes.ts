import { z } from "zod";
import {
  createSourcePrice,
  sourcePriceHistoryItem,
  sourcePriceStatus,
  sourceQuery,
  uuid,
} from "./purchasing.ts";

const catalogStatus = z.enum([...sourcePriceStatus.options, "archived"]);
const day = createSourcePrice.shape.validFrom;
const currency = createSourcePrice.shape.currency;
const unitCode = createSourcePrice.shape.unitCode;
const conditions = createSourcePrice.shape.conditions;
const priceRevision = uuid.toLowerCase();
const listCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);

export const purchasingPriceSelectionQuery = z.strictObject({
  asOf: day,
  q: z.string().trim().min(1).max(100).optional(),
  articleId: uuid.optional(),
  categoryId: uuid.optional(),
  itemGroupId: uuid.optional(),
  supplierId: uuid.optional(),
  listCode: listCode.optional(),
  currency: currency.optional(),
  unitCode: unitCode.optional(),
  status: catalogStatus.optional(),
});

export const purchasingPriceCatalogQuery = purchasingPriceSelectionQuery.extend(
  {
    ...sourceQuery.shape,
  },
);

const purchasingPriceCatalogItem = z.strictObject({
  supplierId: uuid,
  supplierName: z.string(),
  sourceId: uuid,
  sourceVersion: z.int().positive(),
  articleId: uuid,
  articleName: z.string(),
  sku: z.string(),
  supplierSku: z.string(),
  itemGroupId: uuid.nullable(),
  status: catalogStatus,
  price: sourcePriceHistoryItem.omit({ status: true }),
});

export const purchasingPriceCatalogPage = z.strictObject({
  items: z.array(purchasingPriceCatalogItem),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});

const selection = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("ids"),
    asOf: day,
    ids: z
      .array(priceRevision)
      .min(1)
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  z.strictObject({
    kind: z.literal("query"),
    query: purchasingPriceSelectionQuery,
  }),
]);

export const purchasingBulkOperation = z.strictObject({
  amount: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("keep") }),
    z.strictObject({
      kind: z.literal("fixed"),
      net: createSourcePrice.shape.net,
    }),
    z.strictObject({
      kind: z.literal("percent"),
      basisPoints: z.int().min(-10_000).max(100_000),
    }),
    z.strictObject({
      kind: z.literal("adjust"),
      net: createSourcePrice.shape.net,
      subtract: z.boolean(),
    }),
  ]),
  validFrom: day.optional(),
  validUntil: day.nullable().optional(),
  conditions: conditions.unwrap().nullable().optional(),
  rounding: z.enum(["native", "currency", "end90", "end99"]).default("native"),
  edition: z
    .strictObject({ code: listCode, name: z.string().trim().min(1).max(160) })
    .optional(),
});

export const purchasingPriceCsvLimit = 256 * 1024;
export const purchasingPriceCsvRows = 200;

export const purchasingPriceChangeInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("bulk"),
    selection,
    operation: purchasingBulkOperation,
  }),
  z.strictObject({
    kind: z.literal("csv"),
    csv: z.string().min(1).max(purchasingPriceCsvLimit),
  }),
]);

export const purchasingPriceExportInput = z.strictObject({ selection });
export const purchasingPriceExport = z.strictObject({
  csv: z.string(),
  rows: z.int().nonnegative().max(purchasingPriceCsvRows),
});

export type PurchasingPriceCatalogItem = z.output<
  typeof purchasingPriceCatalogItem
>;
export type PurchasingPriceQuery = z.output<
  typeof purchasingPriceSelectionQuery
>;
export type PurchasingPriceSelection = z.output<typeof selection>;
export type PurchasingBulkOperation = z.output<typeof purchasingBulkOperation>;
