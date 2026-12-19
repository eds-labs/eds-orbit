import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPriceListInput, salesPriceRuleInput, type SalesPriceListRevision, type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { priceChangeLimit } from "../../../../../packages/schemas/src/price-changes.ts";
import type { SavedSalesChange } from "../../../../../packages/schemas/src/sales-price-changes.ts";
import { DomainError, hash } from "../../shared.ts";
import { readPriceCsv, restorePriceCsvCell, writePriceCsv } from "../../platform/price-changes/contract.ts";

const columns = [
  "format", "record", "id", "expected_version", "sku", "article_id", "variant_group_id", "list_id", "list_code",
  "list_name", "scope", "customer_id", "group_id", "currency", "unit", "net", "valid_from", "valid_until",
  "archived", "priority", "standard", "terms_json",
] as const;
const format = "orbit-sales-pricing-v1";
type CsvRow = Partial<Record<(typeof columns)[number], string | number>>;

export function priceChangeId(scope: Scope, purpose: string, value: unknown) {
  const digest = hash({ workspace: scope.workspaceId, project: scope.projectId, purpose, value });
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function row(values: CsvRow) {
  return columns.map((column) => String(values[column] ?? ""));
}

export function exportSalesPricingCsv(
  rules: readonly { revision: SalesPriceRuleRevision; sku: string; listCode: string }[],
  lists: readonly SalesPriceListRevision[],
) {
  if (rules.length + lists.length > priceChangeLimit) throw new DomainError("PRICE_CSV_LIMIT", 422);
  return writePriceCsv([
    columns,
    ...lists.map((list) => row({
      format, record: "list", id: list.listId, expected_version: list.version, list_code: list.code,
      list_name: list.name, currency: list.currency, standard: String(list.standard), archived: String(list.archived),
      valid_from: list.validFrom, valid_until: list.validUntil ?? "",
    })),
    ...rules.map(({ revision, sku, listCode }) => {
      const { net, ...value } = "net" in revision.value
        ? revision.value : { ...revision.value, net: "" };
      return row({
        format, record: "rule", id: revision.ruleId, expected_version: revision.version, sku,
        article_id: revision.articleId ?? "", variant_group_id: revision.variantGroupId ?? "",
        list_id: revision.listId ?? "", list_code: listCode, scope: revision.scope,
        customer_id: revision.customerId ?? "", group_id: revision.groupId ?? "",
        currency: revision.currency, unit: revision.unitCode ?? "", net, priority: revision.priority,
        valid_from: revision.validFrom, valid_until: revision.validUntil ?? "",
        archived: String(revision.archived), terms_json: JSON.stringify(value),
      });
    }),
  ]);
}

const csvVersion = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number);
const csvPriority = z.string().regex(/^-?\d{1,5}$/).transform(Number);
const flag = z.enum(["true", "false"]).transform((value) => value === "true");

export function importSalesPricingCsv(scope: Scope, document: string) {
  const [header, ...data] = readPriceCsv(document);
  if (!header || header.length !== columns.length || header.some((entry, index) => entry !== columns[index]))
    throw new DomainError("PRICE_CSV_HEADER", 422);
  const items: { row: number; command: SavedSalesChange }[] = [];
  const errors: { row: number; code: string }[] = [];
  for (const [index, raw] of data.entries()) {
    const row = index + 2;
    try {
      if (raw.length !== columns.length) throw new DomainError("PRICE_CSV_COLUMNS", 422);
      const entry = Object.fromEntries(columns.map((column, i) => [column, restorePriceCsvCell(raw[i]!)])) as Record<(typeof columns)[number], string>;
      if (entry.format !== format) throw new DomainError("PRICE_CSV_VERSION", 422);
      const common = {
        validFrom: entry.valid_from, validUntil: entry.valid_until || null, archived: flag.parse(entry.archived),
        currency: entry.currency, expectedVersion: entry.expected_version ? csvVersion.parse(entry.expected_version) : null,
        requestId: priceChangeId(scope, "sales-csv", entry),
      };
      if (entry.record === "list") {
        const change = salesPriceListInput.parse({
          ...common, listId: entry.id, code: entry.list_code,
          name: entry.list_name, standard: flag.parse(entry.standard),
        });
        items.push({ row, command: { kind: "list", change } });
        continue;
      }
      if (entry.record !== "rule") throw new DomainError("PRICE_CSV_RECORD", 422);
      let value = z.record(z.string(), z.unknown()).parse(JSON.parse(entry.terms_json));
      if (entry.net) {
        if (Object.hasOwn(value, "net")) throw new DomainError("PRICE_CSV_DUPLICATE_AMOUNT", 422);
        value = { ...value, net: entry.net };
      }
      const change = salesPriceRuleInput.parse({
        ...common, ruleId: entry.id, scope: entry.scope, articleId: entry.article_id || null,
        ...(entry.variant_group_id ? { variantGroupId: entry.variant_group_id } : {}),
        listId: entry.list_id || null, unitCode: entry.unit || null, customerId: entry.customer_id || null,
        groupId: entry.group_id || null, priority: csvPriority.parse(entry.priority), value,
      });
      if ((change.articleId && !entry.sku) || (change.listId && !entry.list_code))
        throw new DomainError("PRICE_CSV_MISSING_KEY", 422);
      items.push({ row, command: { kind: "rule", change, csv: { sku: entry.sku, listCode: entry.list_code } } });
    } catch (error) {
      if (!(error instanceof z.ZodError || error instanceof DomainError || error instanceof SyntaxError)) throw error;
      errors.push({ row, code: error instanceof DomainError ? error.code : "PRICE_CSV_INVALID_ROW" });
    }
  }
  return { items, errors };
}
