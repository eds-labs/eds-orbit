import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type * as schemas from "../../../../../packages/schemas/src/purchasing.ts";
import type { PurchasingPriceRevision } from "../../../../../packages/schemas/src/purchasing-partner-history.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import {
  purchasingArticleReferences,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import { audit, DomainError } from "../../shared.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function knownCurrency(currency: string) {
  if (!Object.hasOwn(CURRENCY_DECIMALS, currency))
    throw new DomainError("CURRENCY_UNSUPPORTED", 422);
}

export function projectSourcePrice(
  row: Omit<schemas.SourcePrice, "net" | "validFrom" | "createdAt"> & {
    netMicros: bigint;
    validFrom: Date;
    createdAt: Date;
  },
): schemas.SourcePrice {
  const {
    id,
    sourceVersion,
    currency,
    netMicros,
    unitCode,
    baseUnitCode,
    numerator,
    denominator,
    validFrom,
    createdAt,
  } = row;
  return {
    id,
    sourceVersion,
    currency,
    net: formatMicros(netMicros, 6),
    unitCode,
    baseUnitCode,
    numerator,
    denominator,
    validFrom: validFrom.toISOString().slice(0, 10),
    createdAt: createdAt.toISOString(),
  };
}

async function sourceReference(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
) {
  const row = await tx.purchasingSupplierSource.findFirst({
    where: { ...scopeWhere(scope), supplierId, id: sourceId },
    select: {
      active: true,
      version: true,
      articleId: true,
      supplierSku: true,
      supplierId: true,
    },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (!(await purchasingArticleReferences(tx, scope, [row.articleId])).length)
    throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function priceOptions(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
) {
  const current = await sourceReference(tx, scope, supplierId, sourceId);
  return {
    currencies: Object.keys(CURRENCY_DECIMALS),
    units: await purchasingPriceUnits(tx, scope, current.articleId),
  };
}

export async function priceHistory(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  { page, pageSize }: z.output<typeof schemas.sourceQuery>,
) {
  const current = await sourceReference(tx, scope, supplierId, sourceId);
  const where = { ...scopeWhere(scope), sourceId };
  const rows = await tx.purchasingSourcePrice.findMany({
    where,
    orderBy: [{ validFrom: "desc" }, { sourceVersion: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return {
    items: rows.map(projectSourcePrice),
    total: await tx.purchasingSourcePrice.count({ where }),
    page,
    pageSize,
    sourceVersion: current.version,
  };
}

export async function priceRevision(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  priceId: string,
): Promise<PurchasingPriceRevision> {
  const source = await sourceReference(tx, scope, supplierId, sourceId);
  const row = await tx.purchasingSourcePrice.findFirst({
    where: { ...scopeWhere(scope), sourceId, id: priceId },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return {
    ...projectSourcePrice(row),
    supplierId: source.supplierId,
    sourceId: row.sourceId,
    articleId: source.articleId,
    supplierSku: source.supplierSku,
  };
}

export async function effectivePrice(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  { currency, unitCode, asOf }: z.output<typeof schemas.effectivePriceQuery>,
) {
  await sourceReference(tx, scope, supplierId, sourceId);
  knownCurrency(currency);
  const row = await tx.purchasingSourcePrice.findFirst({
    where: {
      ...scopeWhere(scope),
      sourceId,
      currency,
      unitCode,
      validFrom: { lte: date(asOf) },
    },
    orderBy: [{ validFrom: "desc" }, { sourceVersion: "desc" }],
  });
  return { price: row ? projectSourcePrice(row) : null };
}

export async function appendPrice(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  input: z.output<typeof schemas.createSourcePrice>,
) {
  const current = await sourceReference(tx, scope, supplierId, sourceId);
  if (current.version !== input.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (!current.active) throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...scopeWhere(scope), id: supplierId },
    select: { active: true },
  });
  if (!supplier?.active) throw new DomainError("SUPPLIER_ARCHIVED", 409);
  knownCurrency(input.currency);
  const units = await purchasingPriceUnits(tx, scope, current.articleId);
  const unit = units.find(({ unitCode }) => unitCode === input.unitCode);
  if (!unit) throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
  const changed = await tx.purchasingSupplierSource.updateMany({
    where: {
      ...scopeWhere(scope),
      supplierId,
      id: sourceId,
      version: input.version,
    },
    data: { version: { increment: 1 } },
  });
  if (changed.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  const row = await tx.purchasingSourcePrice.create({
    data: {
      id: randomUUID(),
      ...scopeWhere(scope),
      sourceId,
      ...unit,
      sourceVersion: input.version + 1,
      currency: input.currency,
      netMicros: decimalToMicros(input.net),
      validFrom: date(input.validFrom),
    },
  });
  await audit(tx, scope, "purchasing.source.price_appended", row.id, {
    sourceId,
    sourceVersion: row.sourceVersion,
  });
  return projectSourcePrice(row);
}
