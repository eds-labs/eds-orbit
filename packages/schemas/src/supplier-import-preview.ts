import { z } from "zod";
import { articleReference } from "./purchasing.ts";

export const supplierCsvByteLimit = 128 * 1024;
export const supplierCsvRowLimit = 250;
export const supplierCsvHeader = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\x00-\x1f\x7f]+$/u);
const documentBase64 = z
  .base64()
  .min(1)
  .max(4 * Math.ceil(supplierCsvByteLimit / 3));

const identityColumns = z
  .strictObject({
    supplierSku: supplierCsvHeader.optional(),
    gtin: supplierCsvHeader.optional(),
  })
  .refine(
    (value) =>
      Boolean(value.supplierSku || value.gtin) &&
      value.supplierSku !== value.gtin,
  );

export const supplierCsvInput = z.strictObject({
  base64: documentBase64,
  delimiter: z.enum([",", ";", "\t"]).default(","),
  columns: identityColumns,
});

export const supplierXmlInput = z.strictObject({
  xml: documentBase64,
  columns: identityColumns,
});

export const supplierImportInput = z.union([
  supplierCsvInput,
  supplierXmlInput,
]);

export const supplierImportIssue = z.enum([
  "CSV_COLUMN_COUNT_MISMATCH",
  "SUPPLIER_IDENTIFIER_REQUIRED",
  "SUPPLIER_SKU_INVALID",
  "GTIN_INVALID",
  "SOURCE_NOT_FOUND",
  "SOURCE_INACTIVE",
  "ARTICLE_NOT_PURCHASABLE",
  "GTIN_NOT_LINKED",
  "GTIN_AMBIGUOUS",
  "SUPPLIER_IDENTIFIER_CONFLICT",
  "DUPLICATE_SOURCE",
]);

const rowFields = {
  row: z.int().min(2),
  supplierSku: z.string().nullable(),
  gtin: z.string().nullable(),
};
export const supplierImportPreview = z.strictObject({
  rows: z
    .array(
      z.discriminatedUnion("status", [
        z.strictObject({
          ...rowFields,
          status: z.literal("matched"),
          sourceId: z.uuid(),
          sourceVersion: z.int().positive(),
          article: articleReference,
        }),
        z.strictObject({
          ...rowFields,
          status: z.literal("error"),
          issue: supplierImportIssue,
        }),
      ]),
    )
    .max(supplierCsvRowLimit),
});

export type SupplierImportPreview = z.infer<typeof supplierImportPreview>;
