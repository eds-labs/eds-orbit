import { parse } from "csv-parse/sync";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  inventoryLookupKey,
  isValidGtin,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  supplierCsvByteLimit,
  supplierCsvInput,
  supplierCsvRowLimit,
  supplierImportInput,
  type SupplierImportPreview,
} from "../../../../../packages/schemas/src/supplier-import-preview.ts";
import { purchasingImportArticles } from "../inventory/contract.ts";
import { DomainError } from "../../shared.ts";
import { readSupplierXml } from "./supplier-import-xml.ts";

const MAX_COLUMNS = 50;
const MAX_RECORD_SIZE = 4096;
const control = /[\x00-\x1f\x7f]/u;
const normalizedSku = (sku: string) => sku.normalize("NFC").toLowerCase();
const normalizedHeader = (name: string) => name.trim().normalize("NFC");
type Result = SupplierImportPreview["rows"][number];
type Row = Pick<Result, "row" | "supplierSku" | "gtin">;
type Issue = Extract<Result, { status: "error" }>["issue"];
const failure = (
  row: Row,
  issue: Issue,
): Extract<Result, { status: "error" }> => ({ ...row, status: "error", issue });
type ReadyRow = Row & { skuKey: string | null; gtinKey: string | null };

type CsvInput = z.output<typeof supplierCsvInput>;
type ImportInput = z.output<typeof supplierImportInput>;

export function readSupplierCsv(input: CsvInput) {
  const bytes = Buffer.from(input.base64, "base64");
  if (bytes.length > supplierCsvByteLimit)
    throw new DomainError("SUPPLIER_CSV_TOO_LARGE", 413);
  let records: string[][];
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    records = parse(text, {
      bom: true,
      delimiter: input.delimiter,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: MAX_RECORD_SIZE,
      to: supplierCsvRowLimit + 2,
    });
  } catch {
    // Library errors include supplied cell text. Return a fixed error.
    throw new DomainError("SUPPLIER_CSV_INVALID", 422);
  }
  const [header, ...data] = records;
  if (data.length > supplierCsvRowLimit)
    throw new DomainError("SUPPLIER_CSV_TOO_MANY_ROWS", 422);
  if (!header || !data.length) throw new DomainError("SUPPLIER_CSV_EMPTY", 422);
  const columns = header.map(normalizedHeader);
  if (
    columns.length > MAX_COLUMNS ||
    new Set(columns).size !== columns.length ||
    columns.some((name) => !name || name.length > 128 || control.test(name))
  ) {
    throw new DomainError("SUPPLIER_CSV_HEADER_INVALID", 422);
  }
  return { columns, data };
}

export function readSupplierDocument(input: ImportInput) {
  return "xml" in input
    ? readSupplierXml({ base64: input.xml })
    : readSupplierCsv(input);
}

function invalidMapping(input: ImportInput) {
  return new DomainError(
    "xml" in input
      ? "SUPPLIER_XML_MAPPING_INVALID"
      : "SUPPLIER_CSV_MAPPING_INVALID",
    422,
  );
}

export function supplierImportColumn(
  input: ImportInput,
  columns: string[],
  name?: string,
) {
  if (!name) return -1;
  const column = columns.indexOf(normalizedHeader(name));
  if (column < 0) throw invalidMapping(input);
  return column;
}

function readRows(
  input: ImportInput,
  { columns, data }: ReturnType<typeof readSupplierDocument>,
): (ReadyRow | Extract<Result, { status: "error" }>)[] {
  const skuColumn = supplierImportColumn(
    input,
    columns,
    input.columns.supplierSku,
  );
  const gtinColumn = supplierImportColumn(input, columns, input.columns.gtin);
  if (skuColumn === gtinColumn) throw invalidMapping(input);
  return data.map((record, index) => {
    const row = { row: index + 2, supplierSku: null, gtin: null };
    if (record.length !== columns.length)
      return failure(row, "CSV_COLUMN_COUNT_MISMATCH");
    const sku = record[skuColumn]?.trim() || null;
    const gtin = record[gtinColumn]?.trim() || null;
    if (!sku && !gtin) return failure(row, "SUPPLIER_IDENTIFIER_REQUIRED");
    if (
      sku &&
      (sku.length > 160 || normalizedSku(sku).length > 200 || control.test(sku))
    )
      return failure(row, "SUPPLIER_SKU_INVALID");
    if (gtin && !isValidGtin(gtin))
      return failure({ ...row, supplierSku: sku }, "GTIN_INVALID");
    return {
      ...row,
      supplierSku: sku,
      gtin,
      skuKey: sku ? normalizedSku(sku) : null,
      gtinKey: gtin ? inventoryLookupKey(gtin) : null,
    };
  });
}

export async function assertActiveImportSupplier(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
) {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...tenant, id: supplierId },
    select: { active: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  if (!supplier.active) throw new DomainError("SUPPLIER_ARCHIVED", 409);
}

/** Match only persisted sources and the Inventory article identities accessible to the actor. */
export async function matchSupplierImport(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: ImportInput,
  table: ReturnType<typeof readSupplierDocument>,
): Promise<SupplierImportPreview> {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const parsed = readRows(input, table);
  const valid = parsed.filter((row): row is ReadyRow => "skuKey" in row);
  const sourceProjection = {
    id: true,
    active: true,
    articleId: true,
    supplierSkuNormalized: true,
    version: true,
  } as const;
  const skuKeys = [
    ...new Set(valid.flatMap(({ skuKey }) => (skuKey ? [skuKey] : []))),
  ];
  const sourcesBySku = await tx.purchasingSupplierSource.findMany({
    where: { ...tenant, supplierId, supplierSkuNormalized: { in: skuKeys } },
    select: sourceProjection,
  });
  const { articles, gtinMatches } = await purchasingImportArticles(tx, scope, {
    articleIds: sourcesBySku.map((source) => source.articleId),
    gtins: valid.flatMap(({ gtin }) => (gtin ? [gtin] : [])),
  });
  const gtinSources = await tx.purchasingSupplierSource.findMany({
    where: {
      ...tenant,
      supplierId,
      articleId: {
        in: [...new Set(gtinMatches.map((match) => match.articleId))],
      },
    },
    select: sourceProjection,
  });
  const bySku = new Map(
    sourcesBySku.map((source) => [source.supplierSkuNormalized, source]),
  );
  const byArticle = new Map(
    gtinSources.map((source) => [source.articleId, source]),
  );
  const articleById = new Map(articles.map((item) => [item.article.id, item]));
  const byGtin = new Map<string, Set<string>>();
  for (const { key, articleId } of gtinMatches) {
    const ids = byGtin.get(key) ?? new Set<string>();
    ids.add(articleId);
    byGtin.set(key, ids);
  }
  const result = parsed.map((entry): Result => {
    if ("status" in entry) return entry;
    const { skuKey, gtinKey, ...row } = entry;
    const bySupplierSku = skuKey ? bySku.get(skuKey) : undefined;
    if (skuKey && !bySupplierSku) return failure(row, "SOURCE_NOT_FOUND");
    const gtinArticleIds = gtinKey ? byGtin.get(gtinKey) : undefined;
    if (gtinArticleIds && gtinArticleIds.size > 1)
      return failure(row, "GTIN_AMBIGUOUS");
    const gtinArticleId = gtinArticleIds?.values().next().value;
    if (bySupplierSku && gtinKey && gtinArticleId !== bySupplierSku.articleId) {
      return failure(row, "SUPPLIER_IDENTIFIER_CONFLICT");
    }
    const source = bySupplierSku ?? byArticle.get(gtinArticleId ?? "");
    if (!source) return failure(row, "GTIN_NOT_LINKED");
    if (!source.active) return failure(row, "SOURCE_INACTIVE");
    const item = articleById.get(source.articleId);
    if (!item?.purchasable) return failure(row, "ARTICLE_NOT_PURCHASABLE");
    return {
      ...row,
      status: "matched",
      sourceId: source.id,
      sourceVersion: source.version,
      article: item.article,
    };
  });
  const occurrences = new Map<string, number>();
  for (const row of result) {
    if (row.status === "matched")
      occurrences.set(row.sourceId, (occurrences.get(row.sourceId) ?? 0) + 1);
  }
  return {
    rows: result.map((row) =>
      row.status === "matched" && (occurrences.get(row.sourceId) ?? 0) > 1
        ? failure(
            { row: row.row, supplierSku: row.supplierSku, gtin: row.gtin },
            "DUPLICATE_SOURCE",
          )
        : row,
    ),
  };
}

/** Preview never writes an import, source, price or stock record. */
export async function previewSupplierImport(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  raw: unknown,
): Promise<SupplierImportPreview> {
  await assertActiveImportSupplier(tx, scope, supplierId);
  const input = supplierImportInput.parse(raw);
  return matchSupplierImport(
    tx,
    scope,
    supplierId,
    input,
    readSupplierDocument(input),
  );
}
