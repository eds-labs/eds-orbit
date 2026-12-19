import { createHash, randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  convert,
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import * as schemas from "../../../../../packages/schemas/src/purchasing.ts";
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

export function knownCurrency(currency: string) {
  if (!Object.hasOwn(CURRENCY_DECIMALS, currency))
    throw new DomainError("CURRENCY_UNSUPPORTED", 422);
}

export function projectSourcePrice(
  row: Omit<
    schemas.SourcePrice,
    | "net"
    | "validFrom"
    | "validUntil"
    | "conditions"
    | "appliedTierMinimum"
    | "appliedDiscountBasisPoints"
    | "appliedDiscountMinimum"
    | "createdAt"
  > & {
    netMicros: bigint;
    validFrom: Date;
    validUntil?: Date | null;
    conditions?: unknown;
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
    validUntil,
    conditions,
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
    ...(validUntil && { validUntil: validUntil.toISOString().slice(0, 10) }),
    ...(conditions != null && {
      conditions: schemas.sourcePriceConditions.parse(conditions),
    }),
    createdAt: createdAt.toISOString(),
  };
}

function normalizedDecimal(value: string) {
  return formatMicros(decimalToMicros(value), 6);
}

export function normalizedConditions({
  minOrderQuantity,
  orderMultiple,
  tiers,
  discountTiers,
}: z.output<typeof schemas.sourcePriceConditions>) {
  return {
    ...(minOrderQuantity && {
      minOrderQuantity: normalizedDecimal(minOrderQuantity),
    }),
    ...(orderMultiple && { orderMultiple: normalizedDecimal(orderMultiple) }),
    ...(tiers && {
      tiers: tiers.map(({ minQuantity, net }) => ({
        minQuantity: normalizedDecimal(minQuantity),
        net: normalizedDecimal(net),
      })),
    }),
    ...(discountTiers && {
      discountTiers: discountTiers.map(({ minQuantity, basisPoints }) => ({
        minQuantity: normalizedDecimal(minQuantity),
        basisPoints,
      })),
    }),
  };
}

/** Resolves a catalog revision for an exact quantity in the order unit. */
export function resolvePriceQuantity(
  price: schemas.SourcePrice,
  quantity: string,
): schemas.SourcePrice {
  if (!price.conditions) return price;
  const amount = decimalToMicros(quantity);
  const { minOrderQuantity, orderMultiple, tiers, discountTiers } =
    price.conditions;
  if (minOrderQuantity && amount < decimalToMicros(minOrderQuantity))
    throw Object.assign(new DomainError("PURCHASE_MINIMUM_QUANTITY", 422), {
      detail: { minOrderQuantity },
    });
  if (orderMultiple && amount % decimalToMicros(orderMultiple) !== 0n)
    throw Object.assign(new DomainError("PURCHASE_ORDER_MULTIPLE", 422), {
      detail: { orderMultiple },
    });
  const tier = tiers?.findLast(
    ({ minQuantity }) => decimalToMicros(minQuantity) <= amount,
  );
  if (tier)
    return { ...price, net: tier.net, appliedTierMinimum: tier.minQuantity };

  const discount = discountTiers?.findLast(
    ({ minQuantity }) => decimalToMicros(minQuantity) <= amount,
  );
  if (!discount) return price;
  // Express the retained share as a decimal before one half-even rounding.
  const retainedRate = formatMicros(
    (10_000n - BigInt(discount.basisPoints)) * 100n,
    6,
  );
  return {
    ...price,
    net: formatMicros(convert(decimalToMicros(price.net), retainedRate, 6), 6),
    appliedDiscountBasisPoints: discount.basisPoints,
    appliedDiscountMinimum: discount.minQuantity,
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
  return articlePriceOptions(tx, scope, supplierId, current.articleId);
}

export async function articlePriceOptions(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  articleId: string,
) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...scopeWhere(scope), id: supplierId },
    select: { defaultPurchaseCurrency: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return {
    currencies: Object.keys(CURRENCY_DECIMALS),
    defaultPurchaseCurrency: supplier.defaultPurchaseCurrency,
    units: await purchasingPriceUnits(tx, scope, articleId),
  };
}

type HistoryItem = z.output<typeof schemas.sourcePriceHistoryItem>;
type HistoryRow = Parameters<typeof projectSourcePrice>[0] & {
  status: HistoryItem["status"] | null;
  publicationReason: string | null;
  total: number;
};

export async function priceHistory(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  { page, pageSize, asOf, currency, unitCode, status }: z.output<typeof schemas.sourcePriceHistoryQuery>,
) {
  const current = await sourceReference(tx, scope, supplierId, sourceId);
  if (currency) knownCurrency(currency);
  const on = asOf ? date(asOf) : null;
  const rows = await tx.$queryRaw<(HistoryRow | { id: null; total: number })[]>`
    WITH ranked AS (
      SELECT price.*, supplier.active AND ${current.active} AS "sourceActive",
        row_number() OVER (
          PARTITION BY price.currency, price."unitCode"
          ORDER BY (price."validFrom" <= ${on}::date) DESC,
            price."validFrom" DESC, price."sourceVersion" DESC
        ) AS rank
      FROM "PurchasingSourcePrice" price
      JOIN "PurchasingSupplier" supplier
        ON (supplier."workspaceId", supplier."projectId", supplier.id)
          = (price."workspaceId", price."projectId", ${supplierId}::uuid)
      WHERE price."workspaceId" = ${scope.workspaceId}::uuid
        AND price."projectId" = ${scope.projectId}::uuid
        AND price."sourceId" = ${sourceId}::uuid
        ${currency ? Prisma.sql`AND price.currency = ${currency}` : Prisma.empty}
        ${unitCode ? Prisma.sql`AND price."unitCode" = ${unitCode}` : Prisma.empty}
    ), classified AS (
      SELECT ranked.*,
        CASE
          WHEN ${on}::date IS NULL THEN NULL
          WHEN "validFrom" > ${on}::date THEN 'future'
          WHEN NOT "sourceActive" OR rank <> 1 OR "validUntil" < ${on}::date THEN 'historical'
          ELSE 'current'
        END AS status
      FROM ranked
    ), matching AS (
      SELECT * FROM classified ${status ? Prisma.sql`WHERE status = ${status}` : Prisma.empty}
    )
    SELECT result.*, tally.total
    FROM (SELECT count(*)::int AS total FROM matching) AS tally
    LEFT JOIN LATERAL (
      SELECT * FROM matching
      ORDER BY "validFrom" DESC, "sourceVersion" DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    ) AS result ON true
    ORDER BY result."validFrom" DESC, result."sourceVersion" DESC
  `;
  const prices = rows.filter((row): row is HistoryRow => row.id !== null);
  const ids = prices.map(({ id }) => id);
  const [actors, editions] = asOf && ids.length ? await Promise.all([
    tx.auditEvent.findMany({
      where: {
        ...scopeWhere(scope),
        action: "purchasing.source.price_appended",
        resourceId: { in: ids },
      },
      select: { resourceId: true, actorId: true },
    }),
    tx.$queryRaw<(NonNullable<HistoryItem["priceList"]> & { priceId: string })[]>`
      SELECT entry."priceId", edition.id, edition.code, edition.name, edition.revision
      FROM "PurchasingPriceListEntry" entry
      JOIN "PurchasingPriceListEdition" edition
        ON (edition."workspaceId", edition."projectId", edition."supplierId", edition.id)
          = (entry."workspaceId", entry."projectId", entry."supplierId", entry."editionId")
      WHERE entry."workspaceId" = ${scope.workspaceId}::uuid
        AND entry."projectId" = ${scope.projectId}::uuid
        AND entry."supplierId" = ${supplierId}::uuid
        AND entry."priceId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    `,
  ]) : [[], []];
  const actorByPrice = new Map(actors.map(({ resourceId, actorId }) => [resourceId, actorId]));
  const editionByPrice = new Map(editions.map(({ priceId, ...edition }) => [priceId, edition]));
  return {
    items: prices.map((row): HistoryItem => ({
      ...projectSourcePrice(row),
      ...(row.status && { status: row.status }),
      ...(asOf && row.publicationReason && { reason: row.publicationReason }),
      actorId: actorByPrice.get(row.id),
      priceList: editionByPrice.get(row.id),
    })),
    total: rows[0]?.total ?? 0,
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

async function latestStartedPrice(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  { currency, unitCode, asOf }: z.output<typeof schemas.effectivePriceQuery>,
  requireActive = false,
) {
  const source = await sourceReference(tx, scope, supplierId, sourceId);
  knownCurrency(currency);
  if (requireActive) {
    if (!source.active) return null;
    const supplier = await tx.purchasingSupplier.findFirst({
      where: { ...scopeWhere(scope), id: supplierId },
      select: { active: true },
    });
    if (!supplier?.active) return null;
  }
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
  return row ? projectSourcePrice(row) : null;
}

export async function effectivePrice(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  input: z.output<typeof schemas.effectivePriceQuery>,
) {
  const price = await latestStartedPrice(
    tx,
    scope,
    supplierId,
    sourceId,
    input,
    true,
  );
  if (price?.validUntil && price.validUntil < input.asOf)
    return { price: null };
  return {
    price:
      price && input.quantity
        ? resolvePriceQuantity(price, input.quantity)
        : price,
  };
}

/** Flat imports can only supersede revisions they can represent in their approved diff. */
export async function flatImportPreviousPrice(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  input: z.output<typeof schemas.effectivePriceQuery>,
) {
  const price = await latestStartedPrice(
    tx,
    scope,
    supplierId,
    sourceId,
    input,
  );
  if (price?.conditions || price?.validUntil)
    throw new DomainError("SUPPLIER_IMPORT_PRICE_CONDITIONS_UNSUPPORTED", 409);
  return price;
}

export async function appendPrice(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceId: string,
  input: z.output<typeof schemas.createSourcePrice>,
) {
  const current = await sourceReference(tx, scope, supplierId, sourceId);
  const conditions = input.conditions && normalizedConditions(input.conditions);
  const publicationRequestHash = input.requestId && createHash("sha256")
    .update(JSON.stringify({
      actor: scope.userId,
      supplierId,
      sourceId,
      version: input.version,
      currency: input.currency,
      unitCode: input.unitCode,
      net: normalizedDecimal(input.net),
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      conditions,
      reason: input.reason,
    })).digest("hex");
  if (input.requestId) {
    const existing = await tx.purchasingSourcePrice.findFirst({
      where: { ...scopeWhere(scope), publicationRequestId: input.requestId },
    });
    if (existing) {
      if (existing.publicationRequestHash !== publicationRequestHash)
        throw new DomainError("PRICE_PUBLICATION_REQUEST_CONFLICT", 409);
      return projectSourcePrice(existing);
    }
  }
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
      ...(input.validUntil && { validUntil: date(input.validUntil) }),
      ...(conditions && { conditions }),
      ...(input.requestId && { publicationRequestId: input.requestId, publicationRequestHash }),
      ...(input.reason && { publicationReason: input.reason }),
    },
  });
  await audit(tx, scope, "purchasing.source.price_appended", row.id, {
    sourceId,
    sourceVersion: row.sourceVersion,
  });
  return projectSourcePrice(row);
}
