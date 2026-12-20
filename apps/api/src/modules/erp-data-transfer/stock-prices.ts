import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  key,
  text,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { normalizeInventorySku } from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createSourcePrice } from "../../../../../packages/schemas/src/purchasing.ts";
import { salesPriceRuleInput } from "../../../../../packages/schemas/src/sales-pricing.ts";
import { priceChangeLimit } from "../../../../../packages/schemas/src/price-changes.ts";
import type { PriceChangeAdapter } from "../../platform/price-changes/contract.ts";
import {
  previewPriceChange,
  stagePriceChange,
} from "../../platform/price-changes/service.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  articleOperations,
  createPosition,
  inventoryCode,
  INVENTORY_READ,
  INVENTORY_WRITE,
  MAX_STOCK_QUANTITY,
  moveStock,
} from "../inventory/contract.ts";
import {
  PRICE_READ,
  PRICE_WRITE,
  projectSourcePrice,
  purchasingPriceChangeAdapter,
} from "../purchasing/contract.ts";
import {
  currentRule,
  priceChangeId,
  PRICING_READ,
  PRICING_WRITE,
  salesPriceChangeAdapter,
} from "../sales/contract.ts";
import { MAX_EXPORT_ROWS } from "./csv.ts";
import { referenceNumber, sourceSupplierReference } from "./master.ts";
import type {
  Dataset,
  Field,
  PreparedRow,
  TransferAdapter,
  TransferRow,
} from "./types.ts";

const exportLimit = MAX_EXPORT_ROWS;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const required = (key: string, label: string): Field => ({
  key,
  label,
  required: true,
});
const fail = (code: string, status = 422): never => {
  throw new DomainError(code, status);
};
const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? "";
const net = z
  .string()
  .regex(/^\d{1,12}(?:[.,]\d{1,6})?$/)
  .transform((value) =>
    formatMicros(decimalToMicros(value.replace(",", ".")), 6),
  );
const currency = z
  .string()
  .regex(/^[A-Za-z]{3,4}$/)
  .toUpperCase();
const unit = z.string().trim().min(1).max(32).toLowerCase();
const priceFields = [
  required("sku", "SKU"),
  required("currency", "Currency"),
  required("unit", "Price unit"),
  { key: "net", label: "Net price" },
  required("validFrom", "Valid from"),
  { key: "validUntil", label: "Valid until" },
] as const;
const stockFields = [
  required("sku", "SKU"),
  required("location", "Warehouse location"),
  required("quantity", "Target stock"),
] as const;
const inventoryReference = {
  moduleId: "inventory",
  read: INVENTORY_READ,
  write: [],
} as const;

function bounded<T>(rows: T[]) {
  if (rows.length > exportLimit) fail("ERP_TRANSFER_EXPORT_LIMIT");
  return rows;
}

type Article = {
  id: string;
  sku: string;
  version: number;
  articleType: string;
  lifecycle: string;
  stockMode: string;
  salesEnabled: boolean;
  purchasingEnabled: boolean;
};

async function articleFor(tx: DbTx, scope: Scope, value: string | undefined) {
  const { sku } = z.object({ sku: inventoryCode }).parse({ sku: value });
  const rows = await tx.$queryRaw<Article[]>`
    SELECT id, sku, version, "articleType", lifecycle, "stockMode",
      "salesEnabled", "purchasingEnabled"
    FROM "InventoryArticle"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid
      AND "projectId" = ${scope.projectId}::uuid
      AND inventory_normalize_sku(sku) = ${normalizeInventorySku(sku)}
    LIMIT 2
  `;
  if (rows.length > 1) return fail("ERP_TRANSFER_ARTICLE_AMBIGUOUS");
  return rows[0] ?? fail("ERP_TRANSFER_ARTICLE_REQUIRED");
}

function stockPosition(
  tx: DbTx,
  scope: Scope,
  article: Article,
  location: string,
) {
  return tx.financeStockItem.findFirst({
    where: { ...tenant(scope), sku: article.sku, location },
    select: {
      id: true,
      articleId: true,
      onHand: true,
      reserved: true,
      inspectionOnHand: true,
      version: true,
    },
  });
}

const stockInput = z.object({
  location: key.refine((value) => !/\p{Cc}/u.test(value)),
  quantity: z
    .string()
    .regex(/^\d{1,10}$/)
    .transform(Number)
    .pipe(z.int().nonnegative().max(MAX_STOCK_QUANTITY)),
});
const correctionInput = stockInput.extend({
  reason: text.refine((value) => !/\p{Cc}/u.test(value)),
});

function stockAdapter(correction: boolean): TransferAdapter {
  const reasonField = required("reason", "Movement reason");
  return {
    fields: correction ? [...stockFields, reasonField] : stockFields,
    permissions: [
      { moduleId: "inventory", read: INVENTORY_READ, write: INVENTORY_WRITE },
    ],
    async list(tx, scope) {
      const rows = bounded(
        await tx.financeStockItem.findMany({
          where: tenant(scope),
          select: { sku: true, location: true, onHand: true },
          take: exportLimit + 1,
          orderBy: [{ sku: "asc" }, { location: "asc" }],
        }),
      );
      return rows.map(({ sku, location, onHand }) => ({
        sku,
        location,
        quantity: String(onHand),
        ...(correction && { reason: "" }),
      }));
    },
    async prepare(tx, scope, row) {
      const {
        location,
        quantity: target,
        reason,
      } = correction
        ? correctionInput.parse(row)
        : { ...stockInput.parse(row), reason: "ERP CSV opening stock" };
      const article = await articleFor(tx, scope, row.sku);
      const blocked = articleOperations(article).stock;
      if (blocked) fail(blocked, 409);
      const position = await stockPosition(tx, scope, article, location);
      if (position && position.articleId !== article.id)
        fail("STOCK_POSITION_CONFLICT", 409);
      if (correction && !position) fail("ERP_TRANSFER_STOCK_POSITION_REQUIRED");
      if (!correction && position) {
        const history = await tx.financeStockMovement.findFirst({
          where: { ...tenant(scope), itemId: position.id },
          select: { id: true },
        });
        if (
          history ||
          position.onHand ||
          position.reserved ||
          position.inspectionOnHand
        )
          fail("ERP_TRANSFER_OPENING_STOCK_HAS_HISTORY", 409);
      }
      const current = position?.onHand ?? 0;
      const delta = target - current;
      if (target < (position?.reserved ?? 0)) fail("STOCK_UNAVAILABLE", 409);
      if (Math.abs(delta) > 1_000_000) fail("ERP_TRANSFER_STOCK_DELTA_LIMIT");
      const identity = { sku: article.sku, location };
      const revision = hash({ article: article.version, position });
      const rowKey = JSON.stringify([article.id, location]);
      return {
        key: rowKey,
        revision,
        ...(delta !== 0 && { kind: "book" as const }),
        before: position ? { ...identity, quantity: String(current) } : null,
        after: {
          ...identity,
          quantity: String(target),
          ...(delta !== 0 && {
            movementQuantity: String(delta),
            ...(correction && { reason }),
          }),
        },
        async apply(runId) {
          const savedArticle = await articleFor(tx, scope, article.sku);
          const locked = await stockPosition(tx, scope, savedArticle, location);
          if (
            savedArticle.id !== article.id ||
            hash({ article: savedArticle.version, position: locked }) !==
              revision
          )
            fail("ERP_TRANSFER_STOCK_STALE", 409);
          if (!locked)
            await createPosition(tx, scope, article.id, { location });
          if (!delta) return;
          const itemId =
            locked?.id ??
            (await stockPosition(tx, scope, article, location))?.id;
          if (!itemId) return fail("ERP_TRANSFER_STOCK_POSITION_REQUIRED", 409);
          await moveStock(tx, scope, itemId, {
            externalKey: "erp-csv:" + hash({ runId, rowKey }),
            kind: correction ? "adjustment" : "receipt",
            delta,
            reason,
          });
        },
      };
    },
  };
}

function basicPrice(row: TransferRow) {
  const settings = z.object({ currency, unit, validFrom: date }).parse(row);
  return {
    currency: settings.currency,
    unitCode: settings.unit,
    validFrom: settings.validFrom,
  };
}

function priceValues(
  identity: TransferRow,
  values: { net: string; validUntil?: string | null },
) {
  return {
    ...identity,
    net: net.parse(values.net),
    validUntil: values.validUntil ?? "",
  };
}

function resultingPrice(
  row: TransferRow,
  prior: { net: string; validUntil?: string | null } | null,
) {
  return z.object({ net, validUntil: date.nullable() }).parse({
    net: row.net ?? prior?.net,
    validUntil:
      row.validUntil === undefined
        ? (prior?.validUntil ?? null)
        : row.validUntil || null,
  });
}

async function reviewedPrice({
  tx,
  scope,
  native,
  key,
  before,
  after,
  command,
}: {
  tx: DbTx;
  scope: Scope;
  native: PriceChangeAdapter;
  key: string;
  before: TransferRow | null;
  after: TransferRow;
  command: unknown;
}): Promise<PreparedRow> {
  const review = await native.review(tx, scope, command);
  if (review.status === "blocked")
    fail(review.reason ?? "ERP_TRANSFER_PRICE_BLOCKED");
  return {
    key,
    revision: hash({ review, command }),
    before,
    after,
    command,
    ...(review.status === "warning" && {
      warning: review.reason ?? "ERP_TRANSFER_PRICE_WARNING",
    }),
    apply: (runId) => stagePrices(tx, scope, native, [command], runId),
  };
}

async function stagePrices(
  tx: DbTx,
  scope: Scope,
  native: PriceChangeAdapter,
  commands: unknown[],
  runId: string,
) {
  for (let offset = 0; offset < commands.length; offset += priceChangeLimit) {
    const chunk = commands.slice(offset, offset + priceChangeLimit);
    const selection = { kind: "erp_csv", runId, offset, count: chunk.length };
    const adapter: PriceChangeAdapter = {
      ...native,
      async plan() {
        return { selection, commands: chunk, errors: [] };
      },
    };
    const preview = await previewPriceChange(tx, scope, adapter, selection);
    if (!preview.stageable) fail("ERP_TRANSFER_PRICE_STALE", 409);
    await stagePriceChange(tx, scope, adapter, {
      input: selection,
      fingerprint: preview.fingerprint,
      requestId: priceChangeId(scope, "erp-csv-price-stage", {
        owner: native.owner,
        selection,
        chunk,
      }),
      reason: "ERP CSV import",
    });
  }
}

const priceBatch =
  (native: PriceChangeAdapter) =>
  (tx: DbTx, scope: Scope, rows: readonly PreparedRow[], runId: string) =>
    stagePrices(
      tx,
      moduleScope(scope, native.owner),
      native,
      rows.map(({ command }) => command),
      runId,
    );

type PurchaseExport = {
  sku: string;
  supplierNumber: string;
  currency: string;
  unit: string;
  netMicros: bigint;
  validFrom: Date;
  validUntil: Date | null;
};

const purchase: TransferAdapter = {
  fields: [
    ...priceFields,
    { key: "supplierNumber", label: "Orbit supplier number" },
    { key: "supplierOrbitId", label: "Orbit supplier ID" },
    { key: "supplierSourceSystem", label: "Supplier source system" },
    { key: "supplierSourceId", label: "Supplier external record ID" },
  ],
  permissions: [
    inventoryReference,
    { moduleId: "purchasing", read: PRICE_READ, write: PRICE_WRITE },
  ],
  async list(tx, actorScope) {
    const scope = moduleScope(actorScope, "purchasing");
    await purchasingPriceChangeAdapter.authorizeRead(tx, scope);
    const rows = bounded(
      await tx.$queryRaw<PurchaseExport[]>`
      SELECT DISTINCT ON (p."sourceId")
        a.sku, coalesce(s."formattedNumber", s.number::text) AS "supplierNumber",
        p.currency, p."unitCode" AS unit, p."netMicros", p."validFrom", p."validUntil"
      FROM "PurchasingSourcePrice" p
      JOIN "PurchasingSupplierSource" x
        ON (x."workspaceId", x."projectId", x.id) = (p."workspaceId", p."projectId", p."sourceId")
      JOIN "PurchasingSupplier" s
        ON (s."workspaceId", s."projectId", s.id) = (x."workspaceId", x."projectId", x."supplierId")
      JOIN "InventoryArticle" a
        ON (a."workspaceId", a."projectId", a.id) = (x."workspaceId", x."projectId", x."articleId")
      WHERE p."workspaceId" = ${scope.workspaceId}::uuid AND p."projectId" = ${scope.projectId}::uuid
        AND s.active AND x.active
      ORDER BY p."sourceId",
        (p."validFrom" <= CURRENT_DATE AND (p."validUntil" IS NULL OR p."validUntil" >= CURRENT_DATE)) DESC,
        p."validFrom" DESC, p."sourceVersion" DESC
      LIMIT ${exportLimit + 1}
    `,
    );
    return rows.map(
      ({
        sku,
        supplierNumber,
        currency,
        unit,
        netMicros,
        validFrom,
        validUntil,
      }) => ({
        sku,
        supplierNumber,
        currency,
        unit,
        net: formatMicros(netMicros, 6),
        validFrom: day(validFrom),
        validUntil: day(validUntil),
      }),
    );
  },
  async prepare(tx, actorScope, row) {
    const scope = moduleScope(actorScope, "purchasing");
    await purchasingPriceChangeAdapter.authorizePrepare(tx, scope);
    const article = await articleFor(tx, scope, row.sku);
    const settings = basicPrice(row);
    const supplier = await sourceSupplierReference(tx, scope, row);
    const source =
      (await tx.purchasingSupplierSource.findFirst({
        where: {
          ...tenant(scope),
          supplierId: supplier.id,
          articleId: article.id,
        },
        select: { id: true, version: true, supplierSku: true },
      })) ?? fail("ERP_TRANSFER_SUPPLIER_SOURCE_REQUIRED");

    const priorRow = await tx.purchasingSourcePrice.findFirst({
      where: {
        ...tenant(scope),
        sourceId: source.id,
        currency: settings.currency,
        unitCode: settings.unitCode,
        validFrom: new Date(settings.validFrom),
      },
      orderBy: { sourceVersion: "desc" },
    });
    const prior = priorRow ? projectSourcePrice(priorRow) : null;
    const values = resultingPrice(row, prior);
    const identity = {
      sku: article.sku,
      supplierNumber: referenceNumber(supplier),
      currency: settings.currency,
      unit: settings.unitCode,
      validFrom: settings.validFrom,
    };
    const command = {
      kind: "source",
      line: {
        supplierId: supplier.id,
        sourceId: source.id,
        articleId: article.id,
        sku: article.sku,
        supplierSku: source.supplierSku,
        priceId: prior?.id ?? null,
        price: createSourcePrice.parse({
          ...settings,
          version: source.version,
          net: values.net,
          validUntil: values.validUntil ?? undefined,
          conditions: prior?.conditions,
        }),
      },
    };
    return reviewedPrice({
      tx,
      scope,
      native: purchasingPriceChangeAdapter,
      key: source.id,
      before: prior ? priceValues(identity, prior) : null,
      after: priceValues(identity, values),
      command,
    });
  },
  applyBatch: priceBatch(purchasingPriceChangeAdapter),
};

type SalesExport = {
  sku: string;
  listCode: string;
  currency: string;
  unit: string;
  amountMicros: bigint;
  validFrom: Date;
  validUntil: Date | null;
};

const sale: TransferAdapter = {
  fields: [...priceFields, required("listCode", "Sales price list code")],
  permissions: [
    inventoryReference,
    { moduleId: "sales", read: PRICING_READ, write: PRICING_WRITE },
  ],
  async list(tx, actorScope) {
    const scope = moduleScope(actorScope, "sales");
    await salesPriceChangeAdapter.authorizeRead(tx, scope);
    const rows = bounded(
      await tx.$queryRaw<SalesExport[]>`
      SELECT DISTINCT ON (a.sku, l.code, h.currency, h."unitCode")
        a.sku, l.code AS "listCode", h.currency, h."unitCode" AS unit,
        r."amountMicros", r."validFrom", r."validUntil"
      FROM "SalesPriceRule" h
      JOIN "InventoryArticle" a
        ON (a."workspaceId", a."projectId", a.id) = (h."workspaceId", h."projectId", h."articleId")
      JOIN "SalesPriceList" l
        ON (l."workspaceId", l."projectId", l.id) = (h."workspaceId", h."projectId", h."listId")
      CROSS JOIN LATERAL (
        SELECT *
        FROM "SalesPriceRuleRevision" revision
        WHERE (revision."workspaceId", revision."projectId", revision."ruleId")
          = (h."workspaceId", h."projectId", h.id)
        ORDER BY revision.version DESC LIMIT 1
      ) r
      WHERE h."workspaceId" = ${scope.workspaceId}::uuid AND h."projectId" = ${scope.projectId}::uuid
        AND h.kind = 'price' AND h.scope = 'list' AND h."unitCode" IS NOT NULL
        AND r."amountMicros" IS NOT NULL AND NOT r.archived AND r.priority = 0
        AND r."resolverOptions"->>'channelId' IS NULL
        AND coalesce(r.details->>'campaign', 'false') = 'false'
      ORDER BY a.sku, l.code, h.currency, h."unitCode",
        (r."validFrom" <= CURRENT_DATE AND (r."validUntil" IS NULL OR r."validUntil" >= CURRENT_DATE)) DESC,
        r."validFrom" DESC, h.id
      LIMIT ${exportLimit + 1}
    `,
    );
    return rows.map(
      ({
        sku,
        listCode,
        currency,
        unit,
        amountMicros,
        validFrom,
        validUntil,
      }) => ({
        sku,
        listCode,
        currency,
        unit,
        net: formatMicros(amountMicros, 6),
        validFrom: day(validFrom),
        validUntil: day(validUntil),
      }),
    );
  },
  async prepare(tx, actorScope, row) {
    const scope = moduleScope(actorScope, "sales");
    await salesPriceChangeAdapter.authorizePrepare(tx, scope);
    const article = await articleFor(tx, scope, row.sku);
    const { listCode: code } = z
      .object({ listCode: key.toUpperCase() })
      .parse(row);
    const settings = basicPrice(row);
    const list =
      (await tx.salesPriceList.findFirst({
        where: { ...tenant(scope), code, currency: settings.currency },
        select: { id: true, code: true },
      })) ?? fail("ERP_TRANSFER_SALES_PRICE_LIST_REQUIRED");
    const matches = await tx.$queryRaw<{ id: string }[]>`
      SELECT h.id
      FROM "SalesPriceRule" h
      CROSS JOIN LATERAL (
        SELECT *
        FROM "SalesPriceRuleRevision" revision
        WHERE (revision."workspaceId", revision."projectId", revision."ruleId")
          = (h."workspaceId", h."projectId", h.id)
        ORDER BY revision.version DESC LIMIT 1
      ) r
      WHERE h."workspaceId" = ${scope.workspaceId}::uuid AND h."projectId" = ${scope.projectId}::uuid
        AND h."articleId" = ${article.id}::uuid AND h."listId" = ${list.id}::uuid
        AND h.kind = 'price' AND h.scope = 'list' AND h."unitCode" = ${settings.unitCode}
        AND h.currency = ${settings.currency} AND r."validFrom" = ${settings.validFrom}::date
        AND NOT r.archived AND r.priority = 0
        AND r."resolverOptions"->>'channelId' IS NULL
        AND coalesce(r.details->>'campaign', 'false') = 'false'
      LIMIT 2
    `;
    if (matches.length > 1) fail("ERP_TRANSFER_PRICE_AMBIGUOUS");
    const rowKey = JSON.stringify([
      article.id,
      list.id,
      settings.unitCode,
      settings.currency,
    ]);
    const old = matches[0]
      ? await currentRule(tx, scope, matches[0].id, false)
      : null;
    const prior = old?.value.kind === "price" ? old.value : null;
    if (matches[0] && (!old || !prior)) fail("ERP_TRANSFER_PRICE_STALE", 409);
    const values = resultingPrice(
      row,
      prior && { ...prior, validUntil: old?.validUntil },
    );
    const identity = {
      sku: article.sku,
      listCode: list.code,
      currency: settings.currency,
      unit: settings.unitCode,
      validFrom: settings.validFrom,
    };
    const change = salesPriceRuleInput.parse({
      ...settings,
      validUntil: values.validUntil,
      archived: false,
      scope: "list",
      articleId: article.id,
      listId: list.id,
      customerId: null,
      groupId: null,
      priority: 0,
      ruleId:
        old?.ruleId ?? priceChangeId(scope, "erp-csv-sales-rule", identity),
      expectedVersion: old?.version ?? null,
      requestId: priceChangeId(scope, "erp-csv-sales-price", {
        identity,
        values,
        version: old?.version ?? null,
      }),
      value: {
        ...(prior ?? {
          kind: "price",
          campaign: false,
          combinable: false,
          convert: false,
        }),
        net: values.net,
      },
    });
    return reviewedPrice({
      tx,
      scope,
      native: salesPriceChangeAdapter,
      key: rowKey,
      before: prior
        ? priceValues(identity, { net: prior.net, validUntil: old?.validUntil })
        : null,
      after: priceValues(identity, values),
      command: {
        kind: "rule",
        change,
        csv: { sku: article.sku, listCode: list.code },
      },
    });
  },
  applyBatch: priceBatch(salesPriceChangeAdapter),
};

export const stockPriceAdapters: Partial<Record<Dataset, TransferAdapter>> = {
  openingStock: stockAdapter(false),
  stockCorrections: stockAdapter(true),
  purchasePrices: purchase,
  salePrices: sale,
};
