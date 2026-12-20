import type { ArticleTablePurchasePrices } from "../../platform/modules/article-table-pricing.ts";
import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  PurchaseCostBasis,
  PurchaseCostBasisQuery,
  PurchaseManualCostHistoryQuery,
  PurchaseManualCostInput,
} from "../../../../../packages/schemas/src/purchasing-cost-basis.ts";
import { purchaseOrderAmounts } from "../../../../../packages/schemas/src/purchasing-order-minimum.ts";
import {
  sourcePrice,
  type PurchasePriceUnit,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  purchasingPriceUnits,
  purchasingPriceUnitsBatch,
} from "../inventory/contract.ts";
import { sumPurchaseGoodsNet } from "./order-minimum.ts";
import { COST_WRITE, PRICE_READ } from "./permissions.ts";
import {
  currentComparableCosts,
  currentComparableCostsBatch,
} from "./price-comparison.ts";
import { knownCurrency } from "./prices.ts";

const microsPerUnit = 1_000_000n;
const dayMillis = 86_400_000;
const weightedHistoryDays = 365;
const weightedHistoryLimit = 5_000;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const day = (value: Date) => value.toISOString().slice(0, 10);

type Unavailable = Extract<
  PurchaseCostBasis["lastActual"],
  { status: "unavailable" }
>;
const unavailable = (reason: Unavailable["reason"]): Unavailable => ({
  status: "unavailable",
  reason,
});

/** Round exact micros to the nearest micro, ties to even. Inputs are non-negative. */
function unitNet(numerator: bigint, denominator: bigint) {
  const lower = numerator / denominator;
  const halfway = (numerator % denominator) * 2n;
  const up =
    halfway > denominator || (halfway === denominator && lower % 2n === 1n);
  return formatMicros(lower + (up ? 1n : 0n), 6);
}

async function costUnit(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  unitCode?: string,
) {
  const units = await purchasingPriceUnits(tx, scope, articleId);
  const unit =
    unitCode === undefined
      ? units[0]
      : units.find((item) => item.unitCode === unitCode);
  if (!unit) throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 422);
  return unit;
}

type RetainedReceipt = {
  orderId: string;
  receiptId: string;
  receiptLineId: string;
  orderLineId: string;
  sourceId: string;
  priceSnapshot: Prisma.JsonValue;
  currency: string;
  occurredAt: Date;
  retainedOrderQuantity: Prisma.Decimal;
  retainedBaseQuantity: bigint;
};

type ReceiptWindow = { from: Date; limit: number };

/** The latest receipt and bounded moving window use the same receipt ledger projection. */
function retainedReceiptsQuery(
  scope: Scope,
  articleId: Prisma.Sql,
  currency: string | null,
  before: Date,
  baseUnitCode: Prisma.Sql,
  window?: ReceiptWindow,
) {
  const { workspaceId, projectId } = scope;
  return Prisma.sql`
    SELECT issued.id AS "orderId", receipt.id AS "receiptId", posting.id AS "receiptLineId",
      ordered.id AS "orderLineId", draft_line."supplierSourceId" AS "sourceId",
      draft_line."priceSnapshot", draft.currency, receipt."receivedAt" AS "occurredAt",
      posting.quantity - adjustment.quantity AS "retainedOrderQuantity",
      posting."stockQuantity" - adjustment.stock AS "retainedBaseQuantity"
    FROM "PurchasingOrderLine" ordered
    JOIN "PurchasingOrder" issued ON (issued."workspaceId", issued."projectId", issued.id)
      = (ordered."workspaceId", ordered."projectId", ordered."orderId")
    JOIN "PurchasingOrderDraft" draft ON (draft."workspaceId", draft."projectId", draft.id)
      = (issued."workspaceId", issued."projectId", issued."draftId")
    JOIN "PurchasingOrderDraftLine" draft_line
      ON (draft_line."workspaceId", draft_line."projectId", draft_line."draftId", draft_line.id)
      = (issued."workspaceId", issued."projectId", issued."draftId", ordered."draftLineId")
    JOIN "PurchasingReceiptLine" posting
      ON (posting."workspaceId", posting."projectId", posting."orderId", posting."orderLineId")
      = (ordered."workspaceId", ordered."projectId", ordered."orderId", ordered.id)
    JOIN "PurchasingReceipt" receipt
      ON (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt.id)
      = (posting."workspaceId", posting."projectId", posting."orderId", posting."receiptId")
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(return_line.quantity - replacement.quantity), 0) AS quantity,
        COALESCE(SUM(return_line."stockQuantity" - replacement.stock), 0)::bigint AS stock
      FROM "PurchasingSupplierReturnLine" return_line
      JOIN "PurchasingSupplierReturn" returned
        ON (returned."workspaceId", returned."projectId", returned."orderId", returned.id)
        = (return_line."workspaceId", return_line."projectId", return_line."orderId", return_line."returnId")
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(correction.quantity), 0) AS quantity,
          COALESCE(SUM(correction."stockQuantity"), 0) AS stock
        FROM "PurchasingReplacement" approved
        JOIN "PurchasingReplacementReceipt" correction
          ON (correction."workspaceId", correction."projectId", correction."orderId", correction."replacementId")
          = (approved."workspaceId", approved."projectId", approved."orderId", approved.id)
        WHERE (approved."workspaceId", approved."projectId", approved."orderId", approved."returnLineId")
          = (return_line."workspaceId", return_line."projectId", return_line."orderId", return_line.id)
          AND correction."receivedAt" < ${before}
      ) replacement
      WHERE (return_line."workspaceId", return_line."projectId", return_line."orderId", return_line."sourceReceiptLineId")
        = (posting."workspaceId", posting."projectId", posting."orderId", posting.id)
        AND returned."returnedAt" < ${before}
    ) adjustment
    WHERE ordered."workspaceId" = ${workspaceId}::uuid AND ordered."projectId" = ${projectId}::uuid
      AND ordered."articleId" = ${articleId}
      ${currency === null ? Prisma.empty : Prisma.sql`AND draft.currency = ${currency}`}
      AND receipt."receivedAt" < ${before}
      ${window ? Prisma.sql`AND receipt."receivedAt" >= ${window.from}` : Prisma.empty}
      AND (posting."stockQuantity" <> adjustment.stock OR posting.quantity <> adjustment.quantity)
    ORDER BY ${window ? Prisma.empty : Prisma.sql`(draft_line."priceSnapshot" ->> 'baseUnitCode' = ${baseUnitCode}) DESC NULLS LAST,`}
      receipt."receivedAt" DESC, receipt.id DESC, posting.id DESC
    LIMIT ${window?.limit ?? 1}
  `;
}

function readRetainedReceipts(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  currency: string | null,
  before: Date,
  baseUnitCode: string,
  window?: ReceiptWindow,
) {
  return tx.$queryRaw<RetainedReceipt[]>(
    retainedReceiptsQuery(
      scope,
      Prisma.sql`${articleId}::uuid`,
      currency,
      before,
      Prisma.sql`${baseUnitCode}`,
      window,
    ),
  );
}

type BaseRequest = {
  articleId: string;
  quantity: string;
  baseUnitCode: string;
};

async function readRetainedReceiptBatch(
  tx: DbTx,
  scope: Scope,
  requests: readonly BaseRequest[],
  currency: string | null,
  before: Date,
  window?: ReceiptWindow,
) {
  if (!requests.length) return new Map<string, RetainedReceipt[]>();
  const entries = requests.map(
    ({ articleId, baseUnitCode }) =>
      Prisma.sql`(${articleId}::uuid, ${baseUnitCode}::text)`,
  );
  const result = await tx.$queryRaw<
    (RetainedReceipt & { articleId: string })[]
  >`
    SELECT requested."articleId", receipt.*
    FROM (VALUES ${Prisma.join(entries)}) AS requested ("articleId", "baseUnitCode")
    CROSS JOIN LATERAL (
      ${retainedReceiptsQuery(scope, Prisma.sql`requested."articleId"`, currency, before, Prisma.sql`requested."baseUnitCode"`, window)}
    ) AS receipt
    ORDER BY requested."articleId", receipt."occurredAt" DESC, receipt."receiptId" DESC, receipt."receiptLineId" DESC
  `;
  const rows = new Map<string, RetainedReceipt[]>();
  for (const { articleId, ...receipt } of result) {
    const group = rows.get(articleId) ?? [];
    group.push(receipt);
    rows.set(articleId, group);
  }
  return rows;
}

function normalizeReceipt(row: RetainedReceipt, baseUnitCode: string) {
  const result = sourcePrice.safeParse(row.priceSnapshot);
  if (!result.success || result.data.currency !== row.currency)
    return unavailable("incomplete_history");
  const price = result.data;
  if (price.baseUnitCode !== baseUnitCode)
    return unavailable("incompatible_unit");
  const orderQuantity = decimalToMicros(row.retainedOrderQuantity.toFixed(6));
  const stock = row.retainedBaseQuantity;
  if (
    stock <= 0n ||
    orderQuantity <= 0n ||
    orderQuantity * BigInt(price.numerator) !==
      stock * BigInt(price.denominator) * microsPerUnit
  )
    return unavailable("incomplete_history");
  return {
    price,
    row,
    goodsNetPicos: decimalToMicros(price.net) * orderQuantity,
    stock,
  };
}

type CostedReceipt = Exclude<ReturnType<typeof normalizeReceipt>, Unavailable>;

/** Reports receipt evidence alone. A valuation policy must still define the cost and FX ledger. */
export async function inspectInventoryValuationReceipts(
  tx: DbTx,
  scope: Scope,
  articleId: string,
): Promise<"available" | "missing" | "unavailable"> {
  const actor = await actorScope(scope.workspaceId, scope.projectId, scope.userId);
  if (!actor) return "unavailable";
  const purchasing = moduleScope(actor, "purchasing");
  try {
    authorize(purchasing, PRICE_READ);
    await assertModuleEnabled(tx, purchasing, "purchasing");
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status)) return "unavailable";
    throw error;
  }
  const [unit] = await purchasingPriceUnits(tx, purchasing, articleId);
  if (!unit) return "missing";
  const { before } = basisDates(day(new Date()));
  const [receipt] = await readRetainedReceipts(
    tx, purchasing, articleId, null, before, unit.baseUnitCode,
  );
  if (!receipt || "status" in normalizeReceipt(receipt, unit.baseUnitCode)) return "missing";
  return "available";
}

type IssuedLine = {
  id: string;
  position: number;
  orderedBaseQuantity: number;
  quantity: Prisma.Decimal;
  priceSnapshot: Prisma.JsonValue;
};

/** Split one frozen order-level component by net goods. Largest remainders keep the sum exact. */
function lineCharge(
  charge: bigint,
  lines: { id: string; position: number; goods: bigint }[],
  total: bigint,
  id: string,
) {
  const split = lines.map((line) => ({
    ...line,
    micros: (charge * line.goods) / total,
    remainder: (charge * line.goods) % total,
  }));
  split.sort((a, b) =>
    a.remainder === b.remainder
      ? a.position - b.position
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  const spare = charge - split.reduce((sum, item) => sum + item.micros, 0n);
  const index = split.findIndex((item) => item.id === id);
  return split[index]!.micros + (BigInt(index) < spare ? 1n : 0n);
}

async function allocatedLandedCost(
  tx: DbTx,
  scope: Scope,
  selected: CostedReceipt,
  unit: PurchasePriceUnit,
) {
  const where = tenant(scope);
  const { orderId, orderLineId } = selected.row;
  const order = await tx.purchasingOrder.findFirst({
    where: { ...where, id: orderId },
    select: { commercialAmounts: true, draftId: true },
  });
  const amounts = purchaseOrderAmounts.safeParse(order?.commercialAmounts);
  if (!order || !amounts.success) return unavailable("missing_order_amounts");
  const { goodsNet, freight, minimumOrder, totalNet } = amounts.data;
  // Only accepted stock-order receipts enter this ledger. Direct fulfillment has a separate order/fee snapshot.
  const freightTotal = decimalToMicros(freight?.appliedFreightNet ?? "0");
  const minimumTotal = decimalToMicros(
    minimumOrder?.appliedSurchargeNet ?? "0",
  );
  const orderGoods = decimalToMicros(goodsNet);
  if (
    (freight &&
      (freight.currency !== selected.row.currency ||
        freight.appliedFreightNet === null)) ||
    (minimumOrder && minimumOrder.currency !== selected.row.currency) ||
    orderGoods + freightTotal + minimumTotal !== decimalToMicros(totalNet)
  )
    return unavailable("missing_order_amounts");

  const issued = await tx.$queryRaw<IssuedLine[]>`
    SELECT ordered.id, ordered.position, ordered."orderedBaseQuantity", draft_line.quantity, draft_line."priceSnapshot"
    FROM "PurchasingOrderLine" ordered LEFT JOIN "PurchasingOrderDraftLine" draft_line
      ON (draft_line."workspaceId", draft_line."projectId", draft_line."draftId", draft_line.id)
      = (ordered."workspaceId", ordered."projectId", ${order.draftId}::uuid, ordered."draftLineId")
    WHERE ordered."workspaceId" = ${where.workspaceId}::uuid AND ordered."projectId" = ${where.projectId}::uuid
      AND ordered."orderId" = ${orderId}::uuid
    ORDER BY ordered.position
    LIMIT 501
  `;
  const lines = issued.flatMap((line) => {
    const price = sourcePrice.safeParse(line.priceSnapshot);
    if (
      !price.success ||
      price.data.currency !== selected.row.currency ||
      !line.quantity ||
      line.orderedBaseQuantity <= 0
    )
      return [];
    return [
      {
        ...line,
        goods: sumPurchaseGoodsNet([
          { quantity: line.quantity.toFixed(6), net: price.data.net },
        ]),
      },
    ];
  });
  const target = lines.find(({ id }) => id === orderLineId);
  if (
    !target ||
    lines.length !== issued.length ||
    lines.length > 500 ||
    lines.reduce((sum, line) => sum + line.goods, 0n) !== orderGoods ||
    (orderGoods === 0n && freightTotal + minimumTotal > 0n)
  )
    return unavailable("missing_order_amounts");
  const freightShare = orderGoods
    ? lineCharge(freightTotal, lines, orderGoods, orderLineId)
    : 0n;
  const minimumShare = orderGoods
    ? lineCharge(minimumTotal, lines, orderGoods, orderLineId)
    : 0n;
  const additional = freightShare + minimumShare;
  const numerator = BigInt(unit.numerator);
  const denominator = BigInt(unit.denominator);
  const orderedQty = BigInt(target.orderedBaseQuantity);
  const projected = (share: bigint) =>
    unitNet(share * numerator, orderedQty * denominator);
  const goodsDenominator = selected.stock * microsPerUnit;
  return {
    status: "available" as const,
    net: unitNet(
      (selected.goodsNetPicos * orderedQty + additional * goodsDenominator) *
        numerator,
      goodsDenominator * orderedQty * denominator,
    ),
    additionalNet: projected(additional),
    freightNet: projected(freightShare),
    minimumNet: projected(minimumShare),
    dropshipNet: "0.000000",
    orderLineFreightNet: formatMicros(freightShare, 6),
    orderLineMinimumNet: formatMicros(minimumShare, 6),
  };
}

function receiptNet(receipt: CostedReceipt, unit: PurchasePriceUnit) {
  return unitNet(
    receipt.goodsNetPicos * BigInt(unit.numerator),
    receipt.stock * microsPerUnit * BigInt(unit.denominator),
  );
}

function averageBasis(
  rows: RetainedReceipt[],
  unit: PurchasePriceUnit,
  from: string,
  through: string,
) {
  if (!rows.length) return unavailable("no_history");
  if (rows.length > weightedHistoryLimit) return unavailable("history_limit");
  let goods = 0n;
  let quantity = 0n;
  for (const row of rows) {
    const result = normalizeReceipt(row, unit.baseUnitCode);
    if ("status" in result) return result;
    goods += result.goodsNetPicos;
    quantity += result.stock;
  }
  return {
    status: "available" as const,
    net: unitNet(
      goods * BigInt(unit.numerator),
      quantity * microsPerUnit * BigInt(unit.denominator),
    ),
    provenance: {
      from,
      through,
      eventCount: rows.length,
      baseQuantity: quantity.toString(),
    },
  };
}

type ManualRow = NonNullable<
  Awaited<ReturnType<DbTx["purchasingManualCostRevision"]["findFirst"]>>
>;
function manualRevision(row: ManualRow) {
  const {
    id,
    articleId,
    currency,
    unitCode,
    effectiveOn,
    version,
    netMicros,
    reason,
    recordedAt,
    recordedBy,
  } = row;
  return {
    revisionId: id,
    articleId,
    currency,
    unitCode,
    effectiveOn: day(effectiveOn),
    version,
    net: netMicros === null ? null : formatMicros(netMicros, 6),
    reason,
    recordedAt: recordedAt.toISOString(),
    recordedBy,
  };
}

function manualBasis(row: ManualRow | null, unit: PurchasePriceUnit) {
  if (!row || row.netMicros === null) return unavailable("no_manual_cost");
  if (row.baseUnitCode !== unit.baseUnitCode)
    return unavailable("incompatible_unit");
  return {
    status: "available" as const,
    net: unitNet(
      row.netMicros * BigInt(row.denominator) * BigInt(unit.numerator),
      BigInt(row.numerator) * BigInt(unit.denominator),
    ),
    provenance: manualRevision(row),
  };
}

type CurrentCosts = Awaited<ReturnType<typeof currentComparableCosts>>;
type CurrentBasis = NonNullable<PurchaseCostBasis["preferred"]>;

export type PurchaseCalculationBasis =
  "preferred" | "cheapest" | "lastActual" | "weightedAverage" | "manual";

type LastActual = Omit<
  Extract<PurchaseCostBasis["lastActual"], { status: "available" }>,
  "landed"
>;
export type SelectedPurchaseCost =
  | LastActual
  | PurchaseCostBasis["manual"]
  | PurchaseCostBasis["weightedAverage"]
  | CurrentBasis;

function currentBasis(
  candidate: CurrentCosts["preferred"] | CurrentCosts["cheapest"],
  missing: "no_preferred_source" | "no_comparable_source",
): CurrentBasis {
  if (!candidate) return { status: "unavailable", reason: missing };
  const { sourceId, supplierId, supplierName, quote } = candidate;
  const provenance = { sourceId, supplierId, supplierName };
  if (quote && quote.referenceUnitNet !== undefined)
    return {
      status: "available",
      net: quote.referenceUnitNet,
      provenance: { ...provenance, quote },
    };
  return {
    status: "unavailable",
    reason: "no_eligible_price",
    provenance,
    ...("unavailable" in candidate && { conditions: candidate.unavailable }),
  };
}

function receiptBasis(
  normalized: CostedReceipt,
  unit: PurchasePriceUnit,
): LastActual {
  return {
    status: "available",
    net: receiptNet(normalized, unit),
    provenance: {
      sourceId: normalized.row.sourceId,
      priceId: normalized.price.id,
      receiptId: normalized.row.receiptId,
      receiptLineId: normalized.row.receiptLineId,
      orderId: normalized.row.orderId,
      occurredAt: normalized.row.occurredAt.toISOString(),
      retainedBaseQuantity: normalized.stock.toString(),
    },
  };
}

function basisDates(asOf: string) {
  const before = new Date(date(asOf).getTime() + dayMillis);
  const from = new Date(
    Math.max(
      date("0001-01-01").getTime(),
      before.getTime() - weightedHistoryDays * dayMillis,
    ),
  );
  return { before, from };
}

async function currentManualCosts(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
  currency: string,
  on: string,
) {
  if (!articleIds.length) return [];
  return tx.$queryRaw<ManualRow[]>`
    SELECT picked.*
    FROM (VALUES ${Prisma.join(articleIds.map((id) => Prisma.sql`(${id}::uuid)`))}) AS requested("articleId")
    CROSS JOIN LATERAL (
      SELECT revision.*
      FROM "PurchasingManualCostRevision" revision
      WHERE revision."workspaceId" = ${scope.workspaceId}::uuid AND revision."projectId" = ${scope.projectId}::uuid
        AND revision."articleId" = requested."articleId" AND revision.currency = ${currency}
        AND revision."effectiveOn" <= ${on}::date
      ORDER BY revision."effectiveOn" DESC, revision.version DESC
      LIMIT 1
    ) AS picked
  `;
}

/** Read the selected PR02 basis for all requested concrete base units. */
export async function readSelectedPurchaseCosts(
  tx: DbTx,
  scope: Scope,
  requests: readonly BaseRequest[],
  {
    currency,
    on,
    basis,
  }: { currency: string; on: string; basis: PurchaseCalculationBasis },
): Promise<Map<string, SelectedPurchaseCost>> {
  if (requests.length > 100)
    throw new DomainError("SALES_CALCULATION_COMPONENT_LIMIT", 422);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const purchasing = moduleScope(actor, "purchasing");
  authorize(purchasing, PRICE_READ);
  await assertModuleEnabled(tx, purchasing, "purchasing");
  knownCurrency(currency);
  const unitsById = await purchasingPriceUnitsBatch(
    tx,
    purchasing,
    requests.map(({ articleId }) => articleId),
  );
  const eligible = requests.flatMap((request) => {
    const units = unitsById.get(request.articleId);
    return units?.[0]?.baseUnitCode === request.baseUnitCode
      ? [{ ...request, units, base: units[0] }]
      : [];
  });
  const result = new Map<string, SelectedPurchaseCost>(
    requests.map(({ articleId }) => [
      articleId,
      unavailable("incompatible_unit"),
    ]),
  );

  if (basis === "preferred" || basis === "cheapest") {
    const current = await currentComparableCostsBatch(
      tx,
      purchasing,
      eligible,
      currency,
      on,
    );
    for (const [articleId, costs] of current)
      result.set(
        articleId,
        currentBasis(
          costs[basis],
          basis === "preferred"
            ? "no_preferred_source"
            : "no_comparable_source",
        ),
      );
    return result;
  }

  if (basis === "manual") {
    const manual = new Map(
      (
        await currentManualCosts(
          tx,
          purchasing,
          eligible.map(({ articleId }) => articleId),
          currency,
          on,
        )
      ).map((row) => [row.articleId, row]),
    );
    for (const { articleId, base } of eligible)
      result.set(articleId, manualBasis(manual.get(articleId) ?? null, base));
    return result;
  }

  const { before, from } = basisDates(on);
  const window =
    basis === "weightedAverage"
      ? { from, limit: weightedHistoryLimit + 1 }
      : undefined;
  const receipts = await readRetainedReceiptBatch(
    tx,
    purchasing,
    eligible,
    currency,
    before,
    window,
  );
  const missing = eligible.filter(({ articleId }) => !receipts.has(articleId));
  const alternatives = await readRetainedReceiptBatch(
    tx,
    purchasing,
    missing,
    null,
    before,
    window,
  );
  for (const { articleId, base } of eligible) {
    const rows = receipts.get(articleId);
    if (!rows?.length) {
      const otherCurrency = alternatives
        .get(articleId)
        ?.some((row) => row.currency !== currency);
      result.set(
        articleId,
        unavailable(otherCurrency ? "currency_mismatch" : "no_history"),
      );
      continue;
    }
    if (basis === "weightedAverage") {
      result.set(articleId, averageBasis(rows, base, day(from), on));
      continue;
    }
    const normalized = normalizeReceipt(rows[0]!, base.baseUnitCode);
    result.set(
      articleId,
      "status" in normalized ? normalized : receiptBasis(normalized, base),
    );
  }
  return result;
}

export const readPurchaseArticleTablePrices: ArticleTablePurchasePrices = async (tx, scope, articles, context) => {
  const values = await readSelectedPurchaseCosts(tx, scope, articles, context);
  return new Map([...values].map(([id, value]) => [
    id,
    value.status === "available" ? value.net : null,
  ]));
};

export async function readPurchaseCostBasis(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: PurchaseCostBasisQuery,
): Promise<PurchaseCostBasis> {
  const { currency, asOf, quantity } = input;
  knownCurrency(currency);
  const unit = await costUnit(tx, scope, articleId, input.unitCode);
  // Native purchase price days and historical receipt reporting use UTC date bounds.
  const { before, from } = basisDates(asOf);
  const manualWhere = { ...tenant(scope), articleId, currency };
  const [[latest], weighted, manual, version, current] = await Promise.all([
    readRetainedReceipts(
      tx,
      scope,
      articleId,
      currency,
      before,
      unit.baseUnitCode,
    ),
    readRetainedReceipts(
      tx,
      scope,
      articleId,
      currency,
      before,
      unit.baseUnitCode,
      { from, limit: weightedHistoryLimit + 1 },
    ),
    tx.purchasingManualCostRevision.findFirst({
      where: { ...manualWhere, effectiveOn: { lte: date(asOf) } },
      orderBy: [{ effectiveOn: "desc" }, { version: "desc" }],
    }),
    tx.purchasingManualCostRevision.findFirst({
      where: manualWhere,
      orderBy: { version: "desc" },
      select: { version: true },
    }),
    quantity === undefined
      ? undefined
      : currentComparableCosts(tx, scope, articleId, {
          currency,
          quantity,
          asOf,
          referenceUnitCode: unit.unitCode,
        }),
  ]);
  const alternatives = latest
    ? []
    : await readRetainedReceipts(
        tx,
        scope,
        articleId,
        null,
        before,
        unit.baseUnitCode,
      );
  const missing = alternatives.some((row) => row.currency !== currency)
    ? "currency_mismatch"
    : "no_history";
  const normalized = latest
    ? normalizeReceipt(latest, unit.baseUnitCode)
    : unavailable(missing);
  const lastActual =
    "status" in normalized
      ? normalized
      : {
          ...receiptBasis(normalized, unit),
          landed: await allocatedLandedCost(tx, scope, normalized, unit),
        };
  return {
    articleId,
    currency,
    asOf,
    unitCode: unit.unitCode,
    ...(current && {
      quantity,
      preferred: currentBasis(current.preferred, "no_preferred_source"),
      cheapest: currentBasis(current.cheapest, "no_comparable_source"),
    }),
    lastActual,
    weightedAverage:
      weighted.length === 0 && !latest
        ? unavailable(missing)
        : averageBasis(weighted, unit, day(from), asOf),
    manual: manualBasis(manual, unit),
    manualVersion: version?.version ?? 0,
    canWriteManual: can(scope, COST_WRITE),
  };
}

export async function readPurchaseManualCostHistory(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: PurchaseManualCostHistoryQuery,
) {
  const { currency, page, pageSize } = input;
  knownCurrency(currency);
  await costUnit(tx, scope, articleId);
  const where = { ...tenant(scope), articleId, currency };
  const [rows, total] = await Promise.all([
    tx.purchasingManualCostRevision.findMany({
      where,
      orderBy: { version: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.purchasingManualCostRevision.count({ where }),
  ]);
  return { items: rows.map(manualRevision), total, page, pageSize };
}

export async function appendPurchaseManualCost(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: PurchaseManualCostInput,
) {
  const {
    requestId,
    currency,
    unitCode,
    effectiveOn,
    expectedVersion,
    reason,
  } = input;
  knownCurrency(currency);
  const where = tenant(scope);
  const netMicros = input.net === null ? null : decimalToMicros(input.net);
  const requestHash = hash({
    articleId,
    currency,
    unitCode,
    effectiveOn,
    expectedVersion,
    netMicros: netMicros?.toString() ?? null,
    reason,
    actor: scope.userId,
  });
  // The scoped write transaction serializes project-local request IDs and initial revisions.
  const previous = await tx.purchasingManualCostRevision.findFirst({
    where: { ...where, requestId },
  });
  if (previous) {
    if (previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return manualRevision(previous);
  }
  const unit = await costUnit(tx, scope, articleId, unitCode);
  const tail = await tx.purchasingManualCostRevision.findFirst({
    where: { ...where, articleId, currency },
    orderBy: { version: "desc" },
  });
  const currentVersion = tail?.version ?? 0;
  if (currentVersion !== expectedVersion || currentVersion === 2_147_483_647)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (netMicros === null && !tail)
    throw new DomainError("PURCHASE_MANUAL_COST_MISSING", 409);
  const row = await tx.purchasingManualCostRevision.create({
    data: {
      ...where,
      ...unit,
      id: randomUUID(),
      articleId,
      currency,
      effectiveOn: date(effectiveOn),
      netMicros,
      reason,
      requestId,
      requestHash,
      recordedBy: scope.userId,
      version: currentVersion + 1,
    },
  });
  await audit(tx, scope, "purchasing.manual_cost.revised", row.id, {
    articleId,
    version: row.version,
    retired: row.netMicros === null,
  });
  return manualRevision(row);
}
