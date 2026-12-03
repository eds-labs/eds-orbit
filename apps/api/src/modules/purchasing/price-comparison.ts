import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchaseQuantity,
  type PurchasePriceUnit,
} from "../../../../../packages/schemas/src/purchasing.ts";
import type {
  PriceComparisonQuery,
  PriceComparisonView,
} from "../../../../../packages/schemas/src/purchasing-comparison.ts";
import { supplierStockDefaultMaxAgeMinutes } from "../../../../../packages/schemas/src/supplier-stock.ts";
import { DomainError } from "../../shared.ts";
import { partnerIdentityProjection } from "../crm/contract.ts";
import {
  assessProductOperation,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import { effectiveDropshippingCountries } from "./dropshipping-policy.ts";
import {
  knownCurrency,
  projectSourcePrice,
  resolvePriceQuantity,
} from "./prices.ts";
import { supplierStockFreshUntil } from "./supplier-stock.ts";

type Item = PriceComparisonView["items"][number];
type Source = Pick<
  Item,
  | "sourceId"
  | "supplierId"
  | "supplierName"
  | "supplierSku"
  | "dropshippingApproval"
>;
type SourceApprovalRow = Pick<
  Source,
  "sourceId" | "supplierId" | "supplierName" | "supplierSku"
> & {
  sourceVersion: number;
  supplierVersion: number;
  sourceEnabled: boolean;
  supplierEnabled: boolean;
  sourceCountries: string[];
  supplierCountries: string[];
};
type PriceRow = Parameters<typeof projectSourcePrice>[0] & { sourceId: string };
type Stock = {
  sourceId: string;
  quantity: Prisma.Decimal;
  unitCode: string;
  baseUnitCode: string;
  numerator: string;
  denominator: string;
  observedAt: Date;
  maxAgeMinutes: number;
};

const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function liveSources(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  dropshipCountry?: string,
): Promise<Source[]> {
  const rows = await tx.$queryRaw<SourceApprovalRow[]>`
    SELECT source.id AS "sourceId", supplier.id AS "supplierId",
      partner.name AS "supplierName", source."supplierSku",
      source.version AS "sourceVersion", supplier.version AS "supplierVersion",
      source."dropshipEnabled" AS "sourceEnabled", supplier."dropshipEnabled" AS "supplierEnabled",
      source."dropshipCountries" AS "sourceCountries", supplier."dropshipCountries" AS "supplierCountries"
    FROM "PurchasingSupplierSource" source
    JOIN "PurchasingSupplier" supplier
      ON (supplier."workspaceId", supplier."projectId", supplier.id)
        = (source."workspaceId", source."projectId", source."supplierId")
    JOIN (${partnerIdentityProjection(scope)}) partner ON partner.id = supplier."partnerId"
    WHERE source."workspaceId" = ${scope.workspaceId}::uuid
      AND source."projectId" = ${scope.projectId}::uuid
      AND source."articleId" = ${articleId}::uuid
      AND source.active AND supplier.active
    ORDER BY source.id
  `;
  return rows.flatMap((row) => {
    const {
      sourceId,
      supplierId,
      supplierName,
      supplierSku,
      sourceVersion,
      supplierVersion,
    } = row;
    const source = { sourceId, supplierId, supplierName, supplierSku };
    if (!dropshipCountry) return [source];

    // The SQL query only admits active sources and suppliers.
    const approved = effectiveDropshippingCountries(
      {
        active: true,
        dropshipEnabled: row.sourceEnabled,
        dropshipCountries: row.sourceCountries,
      },
      {
        active: true,
        dropshipEnabled: row.supplierEnabled,
        dropshipCountries: row.supplierCountries,
      },
    );
    return approved.includes(dropshipCountry)
      ? [
          {
            ...source,
            dropshippingApproval: { sourceVersion, supplierVersion },
          },
        ]
      : [];
  });
}

function currentPrices(
  tx: DbTx,
  scope: Scope,
  sources: Source[],
  currency: string,
  on: Date,
) {
  if (sources.length === 0) return [];
  return tx.$queryRaw<PriceRow[]>`
    SELECT DISTINCT ON (price."sourceId", price."unitCode") price.*
    FROM "PurchasingSourcePrice" price
    WHERE price."workspaceId" = ${scope.workspaceId}::uuid
      AND price."projectId" = ${scope.projectId}::uuid
      AND price."sourceId" = ANY(ARRAY[${Prisma.join(sources.map(({ sourceId }) => Prisma.sql`${sourceId}::uuid`))}])
      AND price.currency = ${currency}
      AND price."validFrom" <= ${on}::date
    ORDER BY price."sourceId", price."unitCode", price."validFrom" DESC, price."sourceVersion" DESC
  `;
}

async function currentStock(tx: DbTx, scope: Scope, sources: Source[]) {
  if (sources.length === 0) return new Map<string, Stock>();
  const pairs = sources.map(
    ({ sourceId, supplierId }) =>
      Prisma.sql`(${sourceId}::uuid, ${supplierId}::uuid)`,
  );
  const rows = await tx.$queryRaw<Stock[]>`
    SELECT observed."sourceId", observed.quantity, observed."unitCode",
      observed."baseUnitCode", observed.numerator, observed.denominator, observed."observedAt",
      COALESCE(policy."maxAgeMinutes", ${supplierStockDefaultMaxAgeMinutes}::int) AS "maxAgeMinutes"
    FROM (VALUES ${Prisma.join(pairs)}) AS requested("sourceId", "supplierId")
    CROSS JOIN LATERAL (
      SELECT stock."sourceId", stock.quantity, stock."unitCode", stock."baseUnitCode",
        stock.numerator, stock.denominator, stock."observedAt"
      FROM "PurchasingStockObservation" stock
      WHERE stock."workspaceId" = ${scope.workspaceId}::uuid
        AND stock."projectId" = ${scope.projectId}::uuid
        AND stock."supplierId" = requested."supplierId"
        AND stock."sourceId" = requested."sourceId"
      ORDER BY stock."observedAt" DESC
      LIMIT 1
    ) AS observed
    LEFT JOIN "PurchasingStockPolicy" policy ON policy."workspaceId" = ${scope.workspaceId}::uuid
      AND policy."projectId" = ${scope.projectId}::uuid AND policy."supplierId" = requested."supplierId"
  `;
  return new Map(rows.map((row) => [row.sourceId, row]));
}

function stockView(
  row: Stock | undefined,
  baseUnitCode: string,
  requested: bigint,
  now: Date,
): Item["stock"] {
  if (!row) return { status: "missing" };
  const quantity = row.quantity.toFixed(6);
  const observation = {
    quantity,
    unitCode: row.unitCode,
    observedAt: row.observedAt.toISOString(),
  };
  if (
    now.getTime() >= supplierStockFreshUntil(row.observedAt, row.maxAgeMinutes)
  )
    return { ...observation, status: "stale" };
  const coverage =
    row.baseUnitCode !== baseUnitCode
      ? "unknown"
      : decimalToMicros(quantity) * BigInt(row.numerator) >=
          requested * BigInt(row.denominator)
        ? "sufficient"
        : "insufficient";
  return { ...observation, status: "fresh", coverage };
}

function exactTotal(pico: bigint) {
  const digits = pico.toString().padStart(13, "0");
  const fraction = digits.slice(-12).replace(/0+$/, "");
  return fraction
    ? `${digits.slice(0, -12)}.${fraction}`
    : digits.slice(0, -12);
}

type Candidate = {
  quote: NonNullable<Item["quote"]>;
  total: bigint;
};

function candidate(
  row: PriceRow,
  units: ReadonlyMap<string, PurchasePriceUnit>,
  requested: bigint,
): Candidate | Item["unavailable"][number] {
  const unit = units.get(row.unitCode);
  if (
    !unit ||
    unit.baseUnitCode !== row.baseUnitCode ||
    unit.numerator !== row.numerator ||
    unit.denominator !== row.denominator
  )
    return "unit_incompatible";
  const scaled = requested * BigInt(unit.denominator);
  const orderUnitRatio = BigInt(unit.numerator);
  if (scaled % orderUnitRatio !== 0n) return "quantity_unrepresentable";
  const orderMicros = scaled / orderUnitRatio;
  const orderQuantity = formatMicros(orderMicros, 6);
  if (!purchaseQuantity.safeParse(orderQuantity).success)
    return "quantity_unrepresentable";
  try {
    const price = resolvePriceQuantity(projectSourcePrice(row), orderQuantity);
    const total = decimalToMicros(price.net) * orderMicros;
    return {
      total,
      quote: {
        priceId: price.id,
        unitCode: price.unitCode,
        orderQuantity,
        unitNet: price.net,
        totalNet: exactTotal(total),
        validFrom: price.validFrom,
        ...(price.validUntil ? { validUntil: price.validUntil } : {}),
        ...(price.appliedTierMinimum
          ? { appliedTierMinimum: price.appliedTierMinimum }
          : {}),
        ...(price.appliedDiscountBasisPoints && price.appliedDiscountMinimum
          ? {
              appliedDiscountBasisPoints: price.appliedDiscountBasisPoints,
              appliedDiscountMinimum: price.appliedDiscountMinimum,
            }
          : {}),
      },
    };
  } catch (reason) {
    if (reason instanceof DomainError) {
      if (reason.code === "PURCHASE_MINIMUM_QUANTITY")
        return "minimum_order_quantity";
      if (reason.code === "PURCHASE_ORDER_MULTIPLE") return "order_multiple";
    }
    throw reason;
  }
}

function lowestPrice(
  rows: PriceRow[],
  units: ReadonlyMap<string, PurchasePriceUnit>,
  requested: bigint,
) {
  let best: Candidate | null = null;
  const unavailable = new Set<Item["unavailable"][number]>();
  for (const row of rows) {
    const option = candidate(row, units, requested);
    if (typeof option === "string") unavailable.add(option);
    else if (!best || option.total < best.total) best = option;
  }
  if (rows.length === 0) unavailable.add("no_current_price");
  return { best, unavailable: best ? [] : [...unavailable] };
}

export async function compareArticlePrices(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  {
    currency,
    quantity,
    asOf,
    page,
    pageSize,
    dropshipCountry,
  }: PriceComparisonQuery,
): Promise<PriceComparisonView> {
  const units = await purchasingPriceUnits(tx, scope, articleId);
  knownCurrency(currency);
  const baseUnitCode = units[0]!.baseUnitCode;
  const unitsByCode = new Map(units.map((unit) => [unit.unitCode, unit]));
  if (dropshipCountry) {
    const assessment = await assessProductOperation(tx, scope, {
      action: "order",
      destinationCountry: dropshipCountry,
      reference: { kind: "purchasing_source_selection", id: articleId },
      items: [{ articleId }],
    });
    if (assessment.decision !== "allowed")
      throw new DomainError("DROPSHIPPING_DESTINATION_BLOCKED", 409);
  }
  const sources = await liveSources(tx, scope, articleId, dropshipCountry);
  const on = utcDay(asOf);
  const priceRows = await currentPrices(tx, scope, sources, currency, on);
  const pricesBySource = new Map<string, PriceRow[]>();
  for (const row of priceRows) {
    // A replacement may expire, but it never reactivates an older revision.
    if (row.validUntil && row.validUntil < on) continue;
    const rows = pricesBySource.get(row.sourceId) ?? [];
    rows.push(row);
    pricesBySource.set(row.sourceId, rows);
  }
  const requested = decimalToMicros(quantity);
  const ranked = sources
    .map((source) => ({
      ...source,
      ...lowestPrice(
        pricesBySource.get(source.sourceId) ?? [],
        unitsByCode,
        requested,
      ),
    }))
    .sort((left, right) => {
      if (left.best && right.best && left.best.total !== right.best.total)
        return left.best.total < right.best.total ? -1 : 1;
      if (Boolean(left.best) !== Boolean(right.best)) return left.best ? -1 : 1;
      return left.sourceId.localeCompare(right.sourceId);
    });
  const window = ranked.slice((page - 1) * pageSize, page * pageSize);
  const stock = await currentStock(tx, scope, window);
  const now = new Date();
  return {
    baseUnitCode,
    currency,
    quantity,
    asOf,
    stockCheckedAt: now.toISOString(),
    ...(dropshipCountry && { dropshipCountry }),
    page,
    pageSize,
    total: ranked.length,
    items: window.map(({ best, ...row }) => ({
      ...row,
      quote: best?.quote ?? null,
      stock: stockView(stock.get(row.sourceId), baseUnitCode, requested, now),
    })),
  };
}
