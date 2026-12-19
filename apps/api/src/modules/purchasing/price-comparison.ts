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
> &
  Required<
    Pick<
      Item,
      "preferred" | "supplierLabel" | "leadTimeDays" | "packagingUnitCode"
    >
  >;
type SourceApprovalRow = Omit<Source, "dropshippingApproval"> & {
  articleId: string;
  sourceVersion: number;
  supplierVersion: number;
  sourceEnabled: boolean;
  supplierEnabled: boolean;
  sourceCountries: string[];
  supplierCountries: string[];
};
type PriceRow = Parameters<typeof projectSourcePrice>[0] & {
  sourceId: string;
  articleId: string;
  editionId: string | null;
  listCode: string | null;
  listName: string | null;
  listRevision: number | null;
};
type Unavailable = Item["unavailable"][number];
type OrderOption = NonNullable<Item["options"]>[number];
type ExactQuantity = { numerator: bigint; denominator: bigint };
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
  articleIds: readonly string[],
  dropshipCountry?: string,
): Promise<(Source & { articleId: string })[]> {
  if (!articleIds.length) return [];
  const rows = await tx.$queryRaw<SourceApprovalRow[]>`
    SELECT source.id AS "sourceId", source."articleId", supplier.id AS "supplierId",
      partner.name AS "supplierName", source."supplierSku", source."supplierLabel",
      source.preferred, source."packagingUnitCode",
      COALESCE(source."leadTimeDays", supplier."defaultLeadTimeDays") AS "leadTimeDays",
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
      AND source."articleId" IN (${Prisma.join(articleIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND source.active AND supplier.active
    ORDER BY source.id
  `;
  return rows.flatMap((row) => {
    const {
      sourceId,
      articleId,
      supplierId,
      supplierName,
      supplierSku,
      sourceVersion,
      supplierVersion,
      supplierLabel,
      leadTimeDays,
      packagingUnitCode,
      preferred,
    } = row;
    const source = {
      sourceId,
      articleId,
      supplierId,
      supplierName,
      supplierSku,
      supplierLabel,
      leadTimeDays,
      packagingUnitCode,
      preferred,
    };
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

/** Pick each latest started revision before filtering expiry. An expired replacement never revives older prices. */
function currentPrices(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
  on: Date,
) {
  return tx.$queryRaw<PriceRow[]>`
    WITH latest AS (
      SELECT DISTINCT ON (price."sourceId", price.currency, price."unitCode") price.*, source."articleId"
      FROM "PurchasingSupplierSource" source
      JOIN "PurchasingSupplier" supplier
        ON (supplier."workspaceId", supplier."projectId", supplier.id)
          = (source."workspaceId", source."projectId", source."supplierId")
      JOIN "PurchasingSourcePrice" price
        ON (price."workspaceId", price."projectId", price."sourceId")
          = (source."workspaceId", source."projectId", source.id)
      WHERE source."workspaceId" = ${scope.workspaceId}::uuid
        AND source."projectId" = ${scope.projectId}::uuid
        AND source."articleId" IN (${Prisma.join(articleIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND source.active AND supplier.active
        AND price."validFrom" <= ${on}::date
      ORDER BY price."sourceId", price.currency, price."unitCode", price."validFrom" DESC, price."sourceVersion" DESC
    )
    SELECT latest.*, edition.id AS "editionId", edition.code AS "listCode",
      edition.name AS "listName", edition.revision AS "listRevision"
    FROM latest
    LEFT JOIN "PurchasingPriceListEntry" entry
      ON (entry."workspaceId", entry."projectId", entry."sourceId", entry."priceId")
        = (latest."workspaceId", latest."projectId", latest."sourceId", latest.id)
    LEFT JOIN "PurchasingPriceListEdition" edition
      ON (edition."workspaceId", edition."projectId", edition."supplierId", edition.id)
        = (entry."workspaceId", entry."projectId", entry."supplierId", entry."editionId")
    WHERE latest."validUntil" IS NULL OR latest."validUntil" >= ${on}::date
    ORDER BY latest."sourceId", latest.currency, latest."unitCode"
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
  requested: ExactQuantity,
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
      : decimalToMicros(quantity) *
            BigInt(row.numerator) *
            requested.denominator >=
          requested.numerator * BigInt(row.denominator)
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

/** Display uses six decimals, while totals and ranking retain exact pico-units. */
function referenceUnitNet(total: bigint, referenceMicros: bigint) {
  const quotient = total / referenceMicros;
  const remaining = (total % referenceMicros) * 2n;
  const increment =
    remaining > referenceMicros ||
    (remaining === referenceMicros && quotient % 2n === 1n);
  return formatMicros(quotient + (increment ? 1n : 0n), 6);
}

type Quote = NonNullable<Item["quote"]>;
type Candidate = {
  quote: Quote;
  total: bigint;
};

function candidate(
  row: PriceRow,
  price: ReturnType<typeof projectSourcePrice>,
  unit: PurchasePriceUnit | undefined,
  requested: ExactQuantity,
  referenceMicros: bigint,
): Candidate | Unavailable {
  if (
    !unit ||
    unit.baseUnitCode !== row.baseUnitCode ||
    unit.numerator !== row.numerator ||
    unit.denominator !== row.denominator
  )
    return "unit_incompatible";
  const orderNumerator = requested.numerator * BigInt(unit.denominator);
  const orderDenominator = requested.denominator * BigInt(unit.numerator);
  if (orderNumerator % orderDenominator !== 0n)
    return "quantity_unrepresentable";
  const orderMicros = orderNumerator / orderDenominator;
  const orderQuantity = formatMicros(orderMicros, 6);
  if (!purchaseQuantity.safeParse(orderQuantity).success)
    return "quantity_unrepresentable";
  try {
    const effective = resolvePriceQuantity(price, orderQuantity);
    const total = decimalToMicros(effective.net) * orderMicros;
    const { editionId, listCode, listName, listRevision } = row;
    const priceList =
      editionId &&
      listCode !== null &&
      listName !== null &&
      listRevision !== null
        ? { editionId, code: listCode, name: listName, revision: listRevision }
        : undefined;
    return {
      total,
      quote: {
        priceId: effective.id,
        sourceVersion: effective.sourceVersion,
        unitCode: effective.unitCode,
        orderQuantity,
        unitNet: effective.net,
        totalNet: exactTotal(total),
        referenceUnitNet: referenceUnitNet(total, referenceMicros),
        validFrom: effective.validFrom,
        ...(priceList && { priceList }),
        ...(effective.validUntil && { validUntil: effective.validUntil }),
        ...(effective.appliedTierMinimum && {
          appliedTierMinimum: effective.appliedTierMinimum,
        }),
        ...(effective.appliedDiscountBasisPoints &&
        effective.appliedDiscountMinimum
          ? {
              appliedDiscountBasisPoints: effective.appliedDiscountBasisPoints,
              appliedDiscountMinimum: effective.appliedDiscountMinimum,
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
  requested: ExactQuantity,
  referenceMicros: bigint,
  currency: string,
) {
  let best: Candidate | null = null;
  const unavailable = new Set<Unavailable>();
  const otherCurrencies = new Set<string>();
  const options: OrderOption[] = [];
  for (const row of rows) {
    if (row.currency !== currency) {
      otherCurrencies.add(row.currency);
      continue;
    }
    const price = projectSourcePrice(row);
    const option = candidate(
      row,
      price,
      units.get(row.unitCode),
      requested,
      referenceMicros,
    );
    const { minOrderQuantity, orderMultiple } = price.conditions ?? {};
    options.push({
      unitCode: row.unitCode,
      ...(minOrderQuantity && { minimumOrderQuantity: minOrderQuantity }),
      ...(orderMultiple && { orderMultiple }),
      ...(typeof option === "string" && { unavailable: option }),
    });
    if (typeof option === "string") unavailable.add(option);
    else if (!best || option.total < best.total) best = option;
  }
  if (options.length === 0)
    unavailable.add(
      otherCurrencies.size > 0 ? "currency_incompatible" : "no_current_price",
    );
  return {
    best,
    unavailable: best ? [] : [...unavailable],
    options,
    otherCurrencies: [...otherCurrencies],
  };
}

type ComparisonInput = Omit<PriceComparisonQuery, "page" | "pageSize">;

async function rankArticlePrices(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  {
    currency,
    quantity,
    asOf,
    referenceUnitCode,
    dropshipCountry,
  }: ComparisonInput,
) {
  const units = await purchasingPriceUnits(tx, scope, articleId);
  knownCurrency(currency);
  const baseUnitCode = units[0]!.baseUnitCode;
  const unitsByCode = new Map(units.map((unit) => [unit.unitCode, unit]));
  const referenceUnit = unitsByCode.get(referenceUnitCode ?? baseUnitCode);
  if (!referenceUnit) throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
  const referenceMicros = decimalToMicros(quantity);
  const requested = {
    numerator: referenceMicros * BigInt(referenceUnit.numerator),
    denominator: BigInt(referenceUnit.denominator),
  };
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
  const sources = (
    await liveSources(tx, scope, [articleId], dropshipCountry)
  ).map(({ articleId: _articleId, ...source }) => source);
  const priceRows = sources.length
    ? await currentPrices(tx, scope, [articleId], utcDay(asOf))
    : [];
  return {
    ranked: rankSources(
      sources,
      priceRows,
      unitsByCode,
      requested,
      referenceMicros,
      currency,
    ),
    baseUnitCode,
    requested,
    referenceUnitCode: referenceUnit.unitCode,
    units,
  };
}

function rankSources(
  sources: Source[],
  priceRows: PriceRow[],
  unitsByCode: ReadonlyMap<string, PurchasePriceUnit>,
  requested: ExactQuantity,
  referenceMicros: bigint,
  currency: string,
) {
  const pricesBySource = new Map<string, PriceRow[]>();
  for (const row of priceRows) {
    const rows = pricesBySource.get(row.sourceId) ?? [];
    rows.push(row);
    pricesBySource.set(row.sourceId, rows);
  }
  return sources
    .map((source) => ({
      ...source,
      ...lowestPrice(
        pricesBySource.get(source.sourceId) ?? [],
        unitsByCode,
        requested,
        referenceMicros,
        currency,
      ),
    }))
    .sort((left, right) => {
      if (left.best && right.best && left.best.total !== right.best.total)
        return left.best.total < right.best.total ? -1 : 1;
      if (Boolean(left.best) !== Boolean(right.best)) return left.best ? -1 : 1;
      return left.sourceId.localeCompare(right.sourceId);
    });
}

/** Current catalog costs for authorized Purchasing readers. No stock or document writes. */
export async function currentComparableCosts(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: Omit<ComparisonInput, "dropshipCountry">,
) {
  const { ranked, referenceUnitCode } = await rankArticlePrices(
    tx,
    scope,
    articleId,
    input,
  );
  return { referenceUnitCode, ...comparableCosts(ranked) };
}

function comparableCosts(ranked: ReturnType<typeof rankSources>) {
  const preferred = ranked.find((source) => source.preferred);
  const cheapest = ranked[0]?.best ? ranked[0] : undefined;
  return {
    preferred: preferred
      ? {
          sourceId: preferred.sourceId,
          supplierId: preferred.supplierId,
          supplierName: preferred.supplierName,
          quote: preferred.best?.quote ?? null,
          unavailable: preferred.unavailable,
        }
      : null,
    cheapest: cheapest?.best
      ? {
          sourceId: cheapest.sourceId,
          supplierId: cheapest.supplierId,
          supplierName: cheapest.supplierName,
          quote: cheapest.best.quote,
        }
      : null,
  };
}

/** Resolve current native catalog costs at each requested base quantity in one read batch. */
export async function currentComparableCostsBatch(
  tx: DbTx,
  scope: Scope,
  requests: readonly {
    articleId: string;
    units: PurchasePriceUnit[];
    quantity: string;
  }[],
  currency: string,
  on: string,
) {
  if (!requests.length)
    return new Map<string, ReturnType<typeof comparableCosts>>();
  knownCurrency(currency);
  const ids = requests.map(({ articleId }) => articleId);
  const [sourceRows, prices] = await Promise.all([
    liveSources(tx, scope, ids),
    currentPrices(tx, scope, ids, utcDay(on)),
  ]);
  const sourcesByArticle = new Map<string, Source[]>();
  for (const { articleId, ...row } of sourceRows) {
    const rows = sourcesByArticle.get(articleId) ?? [];
    rows.push(row);
    sourcesByArticle.set(articleId, rows);
  }
  const pricesByArticle = new Map<string, PriceRow[]>();
  for (const row of prices) {
    const rows = pricesByArticle.get(row.articleId) ?? [];
    rows.push(row);
    pricesByArticle.set(row.articleId, rows);
  }
  return new Map(
    requests.map(({ articleId, units, quantity }) => {
      const referenceMicros = decimalToMicros(quantity);
      const ranked = rankSources(
        sourcesByArticle.get(articleId) ?? [],
        pricesByArticle.get(articleId) ?? [],
        new Map(units.map((unit) => [unit.unitCode, unit])),
        { numerator: referenceMicros, denominator: 1n },
        referenceMicros,
        currency,
      );
      return [articleId, comparableCosts(ranked)];
    }),
  );
}

export async function compareArticlePrices(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  { page, pageSize, ...input }: PriceComparisonQuery,
): Promise<PriceComparisonView> {
  const { currency, quantity, asOf, dropshipCountry } = input;
  const { ranked, baseUnitCode, requested, referenceUnitCode, units } =
    await rankArticlePrices(tx, scope, articleId, input);
  const window = ranked.slice((page - 1) * pageSize, page * pageSize);
  const stock = await currentStock(tx, scope, window);
  const now = new Date();
  return {
    baseUnitCode,
    referenceUnitCode,
    referenceUnits: units,
    preferredSourceId:
      ranked.find((source) => source.preferred)?.sourceId ?? null,
    cheapestSourceId: ranked[0]?.best ? ranked[0].sourceId : null,
    currency,
    quantity,
    asOf,
    stockCheckedAt: now.toISOString(),
    ...(dropshipCountry && { dropshipCountry }),
    page,
    pageSize,
    total: ranked.length,
    items: window.map(({ best, unavailable, ...row }) => ({
      ...row,
      // Preserve the established reason enum for clients using implicit base units.
      unavailable: input.referenceUnitCode
        ? unavailable
        : unavailable.map((reason) =>
            reason === "currency_incompatible" ? "no_current_price" : reason,
          ),
      quote: best?.quote ?? null,
      stock: stockView(stock.get(row.sourceId), baseUnitCode, requested, now),
    })),
  };
}
