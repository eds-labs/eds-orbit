import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  purchasingPriceCsvLimit,
  purchasingPriceCsvRows,
  type PurchasingPriceCatalogItem,
} from "../../../../../packages/schemas/src/purchasing-price-changes.ts";
import { publishPriceListEdition } from "../../../../../packages/schemas/src/purchasing-price-lists.ts";
import {
  createSourcePrice,
  uuid,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { DomainError } from "../../shared.ts";

const columns = [
  "format",
  "supplier_id",
  "source_id",
  "article_id",
  "sku",
  "supplier_sku",
  "price_id",
  "expected_source_version",
  "currency",
  "unit",
  "net",
  "conditions_json",
  "valid_from",
  "valid_until",
  "list_code",
  "list_name",
  "expected_list_revision",
] as const;
const format = "orbit-purchasing-prices/v1";
const textCell = (value: string) => `text:${value}`;
const quote = (value: string | number) =>
  `"${String(value).replaceAll('"', '""')}"`;
const readText = z
  .string()
  .regex(/^text:[^\r\n\t\x00]{1,250}$/u)
  .transform((value) => value.slice(5));
const list = publishPriceListEdition.shape;
const price = createSourcePrice.shape;
const revision = z
  .string()
  .regex(/^\d{1,10}$/)
  .transform(Number)
  .pipe(price.version);
const csvRow = z
  .strictObject({
    format: z.literal(format),
    supplier_id: uuid.toLowerCase(),
    source_id: uuid.toLowerCase(),
    article_id: uuid.toLowerCase(),
    sku: readText,
    supplier_sku: readText,
    price_id: uuid.toLowerCase().or(z.literal("")),
    expected_source_version: revision,
    currency: price.currency,
    unit: price.unitCode,
    net: z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/),
    conditions_json: z.string(),
    valid_from: price.validFrom,
    valid_until: price.validFrom.or(z.literal("")),
    list_code: list.code.or(z.literal("")),
    list_name: readText.pipe(list.name).or(z.literal("")),
    expected_list_revision: revision.or(z.literal("")),
  })
  .refine((value) => Boolean(value.list_code) === Boolean(value.list_name))
  .refine(
    (value) => Boolean(value.list_code) || value.expected_list_revision === "",
  );

export function writePurchasingPriceCsv(items: PurchasingPriceCatalogItem[]) {
  // Free-text cells use a reversible discriminator. Numeric, date and ID
  // columns are validated domain values and never start with formula syntax.
  const lines = items.map(
    ({
      supplierId,
      sourceId,
      sourceVersion,
      articleId,
      sku,
      supplierSku,
      price,
    }) => [
      format,
      supplierId,
      sourceId,
      articleId,
      textCell(sku),
      textCell(supplierSku),
      price.id,
      sourceVersion,
      price.currency,
      price.unitCode,
      price.net,
      price.conditions ? JSON.stringify(price.conditions) : "",
      price.validFrom,
      price.validUntil ?? "",
      price.priceList?.code ?? "",
      price.priceList ? textCell(price.priceList.name) : "",
      price.priceList?.revision ?? "",
    ],
  );
  const csv =
    [columns, ...lines].map((line) => line.map(quote).join(",")).join("\r\n") +
    "\r\n";
  if (Buffer.byteLength(csv) > purchasingPriceCsvLimit)
    throw new DomainError("PRICE_CSV_TOO_LARGE", 422);
  return csv;
}

export function purchasingPriceCsvTemplate() {
  return columns.map(quote).join(",") + "\r\n";
}

export function readPurchasingPriceCsv(csv: string) {
  if (Buffer.byteLength(csv) > purchasingPriceCsvLimit)
    throw new DomainError("PRICE_CSV_TOO_LARGE", 422);
  let rows: string[][];
  try {
    rows = parse(csv, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
      to: purchasingPriceCsvRows + 2,
    });
  } catch {
    return { lines: [], errors: [{ row: 1, code: "PRICE_CSV_SYNTAX" }] };
  }
  const header = rows.shift();
  if (
    header?.length !== columns.length ||
    !columns.every((key, index) => header[index] === key)
  )
    return { lines: [], errors: [{ row: 1, code: "PRICE_CSV_COLUMNS" }] };
  if (rows.length > purchasingPriceCsvRows)
    throw new DomainError("PRICE_CSV_TOO_MANY_ROWS", 422);
  if (!rows.length)
    return { lines: [], errors: [{ row: 2, code: "PRICE_CSV_EMPTY" }] };

  const parseLine = (fields: string[]) => {
    if (fields.length !== columns.length) return null;
    const parsed = csvRow.safeParse(
      Object.fromEntries(columns.map((key, i) => [key, fields[i]])),
    );
    if (!parsed.success) return null;
    const row = parsed.data;
    let conditions: unknown;
    if (row.conditions_json) {
      try {
        conditions = JSON.parse(row.conditions_json);
      } catch {
        return null;
      }
    }
    const input = createSourcePrice.safeParse({
      version: row.expected_source_version,
      currency: row.currency,
      unitCode: row.unit,
      net: row.net,
      validFrom: row.valid_from,
      validUntil: row.valid_until || undefined,
      conditions,
    });
    if (!input.success) return null;
    return {
      supplierId: row.supplier_id,
      sourceId: row.source_id,
      articleId: row.article_id,
      sku: row.sku,
      supplierSku: row.supplier_sku,
      priceId: row.price_id || null,
      price: input.data,
      edition: row.list_code
        ? {
            code: row.list_code,
            name: row.list_name,
            expectedRevision: row.expected_list_revision || null,
          }
        : null,
    };
  };

  const errors: { row: number; code: string }[] = [];
  const lines = rows.flatMap((fields, index) => {
    const row = index + 2;
    const parsed = parseLine(fields);
    if (!parsed) {
      errors.push({ row, code: "PRICE_CSV_ROW_INVALID" });
      return [];
    }
    return [{ ...parsed, row }];
  });
  return { lines, errors };
}
