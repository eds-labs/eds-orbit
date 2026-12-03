import { z } from "zod";
import {
  articleReference,
  createSourcePrice,
  purchasePriceUnit,
  sourcePrice,
} from "./purchasing.ts";
import {
  supplierCsvHeader,
  supplierCsvInput,
  supplierCsvRowLimit,
  supplierImportIssue,
  supplierXmlInput,
} from "./supplier-import-preview.ts";

const uuid = z.uuid().toLowerCase();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const decision = z.enum(["approve", "reject"]);

export const supplierPriceImportColumns = supplierCsvInput.shape.columns
  .safeExtend({
    net: supplierCsvHeader,
    currency: supplierCsvHeader,
    unitCode: supplierCsvHeader,
    validFrom: supplierCsvHeader,
  })
  .refine((columns) => {
    const headers = Object.values(columns).flatMap((column) =>
      column === undefined ? [] : [column.normalize("NFC")],
    );
    return new Set(headers).size === headers.length;
  });

const prepareColumns = { requestId: uuid, columns: supplierPriceImportColumns };
export const prepareSupplierImportBatch = z.union([
  supplierCsvInput.extend(prepareColumns),
  supplierXmlInput.extend(prepareColumns),
]);

export const decideSupplierImportBatch = z.strictObject({
  requestId: uuid,
  packageHash: digest,
  decision,
});

export const applySupplierImportBatch = z.strictObject({
  requestId: uuid,
  packageHash: digest,
});

export const supplierImportApplication = z.strictObject({
  id: uuid,
  requestId: uuid,
  appliedAt: z.iso.datetime(),
  rows: z
    .array(
      z.strictObject({
        row: z
          .int()
          .min(2)
          .max(supplierCsvRowLimit + 1),
        sourceId: uuid,
        priceId: uuid,
        sourceVersion: createSourcePrice.shape.version,
      }),
    )
    .min(1)
    .max(supplierCsvRowLimit),
});

export const supplierImportBatchIssue = z.enum([
  ...supplierImportIssue.options,
  "PRICE_FIELDS_INVALID",
  "PRICE_CONDITIONS_UNSUPPORTED",
  "CURRENCY_UNSUPPORTED",
  "INVENTORY_UNIT_INCOMPATIBLE",
]);

export const supplierImportBatchQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

export const supplierImportBatchNextPrice = purchasePriceUnit.extend({
  currency: createSourcePrice.shape.currency,
  net: createSourcePrice.shape.net,
  validFrom: createSourcePrice.shape.validFrom,
});

export const supplierImportBatchRow = z.strictObject({
  row: z
    .int()
    .min(2)
    .max(supplierCsvRowLimit + 1),
  sourceId: uuid,
  expectedSourceVersion: createSourcePrice.shape.version,
  article: articleReference,
  previous: sourcePrice.nullable(),
  next: supplierImportBatchNextPrice,
});

export const supplierImportBatchSummary = z.strictObject({
  id: uuid,
  supplierId: uuid,
  requestId: uuid,
  packageHash: digest,
  preparedAt: z.iso.datetime(),
  status: z.enum(["prepared", "approved", "rejected", "applied"]),
  rowCount: z.int().min(1).max(supplierCsvRowLimit),
  unchangedCount: z.int().min(0).max(supplierCsvRowLimit),
});

export const supplierImportBatch = supplierImportBatchSummary.extend({
  rows: z.array(supplierImportBatchRow).min(1).max(supplierCsvRowLimit),
  application: supplierImportApplication.nullable(),
  decision: z
    .strictObject({
      id: uuid,
      requestId: uuid,
      decision,
      decidedAt: z.iso.datetime(),
    })
    .nullable(),
});

export const supplierImportBatchPage = z.strictObject({
  items: z.array(supplierImportBatchSummary),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
});

export type SupplierImportBatch = z.output<typeof supplierImportBatch>;
export type SupplierImportBatchRow = z.output<typeof supplierImportBatchRow>;
export type SupplierImportBatchPage = z.output<typeof supplierImportBatchPage>;
export type PrepareSupplierImportBatch = z.output<
  typeof prepareSupplierImportBatch
>;
export type DecideSupplierImportBatch = z.output<
  typeof decideSupplierImportBatch
>;

export type ApplySupplierImportBatch = z.output<
  typeof applySupplierImportBatch
>;
export type SupplierImportApplication = z.output<
  typeof supplierImportApplication
>;
