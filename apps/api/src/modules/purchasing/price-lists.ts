import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  PriceListEdition,
  PriceListEditionPage,
  PublishPriceListEdition,
  priceListEditionQuery,
} from "../../../../../packages/schemas/src/purchasing-price-lists.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { purchasingArticleReferences } from "../inventory/contract.ts";
import { appendPrice, knownCurrency, projectSourcePrice } from "./prices.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

type EditionRow = {
  id: string;
  supplierId: string;
  code: string;
  name: string;
  revision: number;
  currency: string;
  validFrom: Date;
  validUntil: Date | null;
  createdAt: Date;
};

function summary(edition: EditionRow, entryCount: number) {
  return {
    id: edition.id,
    supplierId: edition.supplierId,
    code: edition.code,
    name: edition.name,
    revision: edition.revision,
    currency: edition.currency,
    validFrom: edition.validFrom.toISOString().slice(0, 10),
    validUntil: edition.validUntil?.toISOString().slice(0, 10) ?? null,
    createdAt: edition.createdAt.toISOString(),
    entryCount,
  };
}

async function requireSupplier(tx: DbTx, scope: Scope, supplierId: string) {
  // List editions expose sensitive price data for Inventory-backed sources.
  await purchasingArticleReferences(tx, scope, []);
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...scopeWhere(scope), id: supplierId },
    select: { active: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

export async function listPriceListEditions(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { page, pageSize, code }: z.output<typeof priceListEditionQuery>,
): Promise<PriceListEditionPage> {
  await requireSupplier(tx, scope, supplierId);
  const where = {
    ...scopeWhere(scope),
    supplierId,
    ...(code === undefined ? {} : { code }),
  };
  const [editions, total] = await Promise.all([
    tx.purchasingPriceListEdition.findMany({
      where,
      orderBy:
        code === undefined
          ? [{ createdAt: "desc" }, { id: "desc" }]
          : { revision: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.purchasingPriceListEdition.count({ where }),
  ]);
  if (editions.length === 0) return { items: [], total, page, pageSize };
  const groups = await tx.purchasingPriceListEntry.groupBy({
    by: ["editionId"],
    where: {
      ...scopeWhere(scope),
      supplierId,
      editionId: { in: editions.map(({ id }) => id) },
    },
    _count: { _all: true },
  });
  const counts = new Map(
    groups.map(({ editionId, _count }) => [editionId, _count._all]),
  );
  const items = editions.map((edition) => {
    const count = counts.get(edition.id);
    if (!count) throw new DomainError("PRICE_LIST_ENTRIES_MISSING", 409);
    return summary(edition, count);
  });
  return { items, total, page, pageSize };
}

type EntryRow = Parameters<typeof projectSourcePrice>[0] & {
  sourceId: string;
  articleId: string;
  supplierSku: string;
  position: number;
};

async function readEdition(
  tx: DbTx,
  scope: Scope,
  edition: EditionRow,
): Promise<PriceListEdition> {
  const rows = await tx.$queryRaw<EntryRow[]>`
    SELECT
      entry."sourceId", entry.position, source."supplierSku", source."articleId",
      price.id, price."sourceVersion", price.currency, price."netMicros",
      price."unitCode", price."baseUnitCode", price.numerator, price.denominator,
      price."validFrom", price."validUntil", price.conditions, price."createdAt"
    FROM "PurchasingPriceListEntry" entry
    JOIN "PurchasingSourcePrice" price
      ON (price."workspaceId", price."projectId", price."sourceId", price.id)
       = (entry."workspaceId", entry."projectId", entry."sourceId", entry."priceId")
    JOIN "PurchasingSupplierSource" source
      ON (source."workspaceId", source."projectId", source."supplierId", source.id)
       = (entry."workspaceId", entry."projectId", entry."supplierId", entry."sourceId")
    WHERE entry."workspaceId" = ${scope.workspaceId}::uuid
      AND entry."projectId" = ${scope.projectId}::uuid
      AND entry."supplierId" = ${edition.supplierId}::uuid
      AND entry."editionId" = ${edition.id}::uuid
    ORDER BY entry.position ASC
  `;
  if (rows.length === 0)
    throw new DomainError("PRICE_LIST_ENTRIES_MISSING", 409);
  return {
    ...summary(edition, rows.length),
    entries: rows.map(
      ({ sourceId, articleId, supplierSku, position, ...price }) => ({
        sourceId,
        articleId,
        supplierSku,
        position,
        price: projectSourcePrice(price),
      }),
    ),
  };
}

export async function priceListEditionDetail(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  editionId: string,
): Promise<PriceListEdition> {
  await requireSupplier(tx, scope, supplierId);
  const edition = await tx.purchasingPriceListEdition.findFirst({
    where: { ...scopeWhere(scope), supplierId, id: editionId },
  });
  if (!edition) throw new DomainError("NOT_FOUND", 404);
  return readEdition(tx, scope, edition);
}

export async function publishPriceList(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: PublishPriceListEdition,
  reason?: string,
): Promise<PriceListEdition> {
  const { active } = await requireSupplier(tx, scope, supplierId);
  const where = scopeWhere(scope);
  const { requestId, ...intent } = input;
  const requestHash = hash({ supplierId, ...intent });

  // The Purchasing route holds the native project writer lock for the entire
  // publication and the source CAS writes which follow.
  const prior = await tx.purchasingPriceListEdition.findFirst({
    where: { ...where, requestId },
  });
  if (prior) {
    if (prior.supplierId !== supplierId || prior.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return readEdition(tx, scope, prior);
  }
  if (!active) throw new DomainError("SUPPLIER_ARCHIVED", 409);

  knownCurrency(input.currency);
  const latest = await tx.purchasingPriceListEdition.findFirst({
    where: { ...where, supplierId, code: input.code },
    orderBy: { revision: "desc" },
    select: { currency: true, revision: true },
  });
  if ((latest?.revision ?? null) !== input.expectedRevision)
    throw new DomainError("PRICE_LIST_REVISION_CONFLICT", 409);
  if (latest && latest.currency !== input.currency)
    throw new DomainError("PRICE_LIST_CURRENCY_CONFLICT", 409);
  const revision = (latest?.revision ?? 0) + 1;
  if (revision > 2_147_483_647)
    throw new DomainError("PRICE_LIST_REVISION_CONFLICT", 409);

  const edition = await tx.purchasingPriceListEdition.create({
    data: {
      id: randomUUID(),
      ...where,
      supplierId,
      code: input.code,
      name: input.name,
      revision,
      currency: input.currency,
      validFrom: utcDay(input.validFrom),
      ...(input.validUntil === undefined
        ? {}
        : { validUntil: utcDay(input.validUntil) }),
      requestId,
      requestHash,
    },
  });
  const entries: Prisma.PurchasingPriceListEntryCreateManyInput[] = [];
  for (const [index, row] of input.entries.entries()) {
    const price = await appendPrice(tx, scope, supplierId, row.sourceId, {
      version: row.expectedSourceVersion,
      currency: input.currency,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      unitCode: row.unitCode,
      net: row.net,
      conditions: row.conditions,
      reason,
    });
    entries.push({
      ...where,
      supplierId,
      editionId: edition.id,
      sourceId: row.sourceId,
      priceId: price.id,
      position: index + 1,
    });
  }
  await tx.purchasingPriceListEntry.createMany({ data: entries });
  await audit(tx, scope, "purchasing.price_list.published", edition.id, {
    supplierId,
    revision,
    entryCount: entries.length,
  });
  return readEdition(tx, scope, edition);
}
