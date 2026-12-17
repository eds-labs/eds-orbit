import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { salesQuantityDecimal } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  orderDraftPricePreviewInput,
  type OrderAppliedPrice,
  type OrderDraftPricePreviewInput,
  type OrderDraftPricePreviewView,
  type OrderPriceEvidence,
  type SalesOrderDraftLine,
  type SalesOrderDraftSnapshot,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import type { SalesCurrency } from "../../../../../packages/schemas/src/sales-line.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { resolveSalesUnitSnapshot } from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { salesLineAmounts } from "./line-amounts.ts";
import { readOrderDraftCustomer } from "./order-draft-terms.ts";
import { PRICING_APPROVE } from "./permissions.ts";
import {
  quoteSalePrices,
  type SalePriceInput,
  type SalePriceQuote,
} from "./price-quote.ts";

type PreviewLine = OrderDraftPricePreviewInput["lines"][number];
type PublicQuote = OrderDraftPricePreviewView["lines"][number];
type StoredLine = SalesOrderDraftSnapshot["lines"][number];
export type DraftOrderPricingLine = {
  line: StoredLine;
  selection: SalesOrderDraftLine["pricing"];
  prior?: StoredLine;
};
type PriceContext = {
  partnerId: string;
  currency: SalesCurrency;
  on: string;
};
type Reviewed = {
  applied: OrderAppliedPrice;
  snapshot: OrderPriceEvidence["snapshot"];
};

function context(partnerId: string, currency: SalesCurrency): PriceContext {
  return { partnerId, currency, on: new Date().toISOString().slice(0, 10) };
}

function approvalPermission(s: Scope) {
  return actorScope(s.workspaceId, s.projectId, s.userId).then((actor) =>
    Boolean(actor && can(moduleScope(actor, "sales"), PRICING_APPROVE)),
  );
}

function manualAmounts(currency: SalesCurrency, line: PreviewLine) {
  if (line.manualUnitNet === undefined) return;
  const { effectiveUnit } = salesLineAmounts(currency, {
    ...line,
    unitNet: line.manualUnitNet,
  });
  return {
    nominal: formatMicros(parseAmount(line.manualUnitNet, currency), currency),
    effective: formatMicros(effectiveUnit, currency),
  };
}

async function quoteLines(
  tx: DbTx,
  s: Scope,
  pricing: PriceContext,
  lines: readonly PreviewLine[],
) {
  const inputs = lines.map((line): SalePriceInput => ({
    ...pricing,
    ...(line.articleId && { articleId: line.articleId }),
    ...(line.itemId && { itemId: line.itemId }),
    unit: line.unitCode,
    quantity: salesQuantityDecimal(line.quantity),
    manualTaxBasisPoints: line.taxBasisPoints,
    manualUnitNet: manualAmounts(pricing.currency, line)?.effective,
  }));
  const quotes: SalePriceQuote[] = [];
  for (let start = 0; start < inputs.length; start += 50) {
    quotes.push(
      ...(await quoteSalePrices(tx, s, inputs.slice(start, start + 50))),
    );
  }
  return quotes;
}

function reviewedPrice(
  line: PreviewLine,
  pricing: PriceContext,
  quote: SalePriceQuote,
): Reviewed | undefined {
  const resolved =
    quote.status === "resolved"
      ? quote
      : line.manualUnitNet !== undefined && quote.status === "approval_required"
        ? quote.candidate
        : undefined;
  if (!resolved) return;
  const manual = manualAmounts(pricing.currency, line);
  const scope =
    resolved.snapshot.assignmentScope ?? resolved.snapshot.ruleScope;
  const applied: OrderAppliedPrice = {
    fingerprint: hash({
      native: resolved.fingerprint,
      lineId: line.id.toLowerCase(),
      setLocation: line.setLocation ?? null,
      manualNet: manual?.nominal ?? null,
      discountBasisPoints: line.discountBasisPoints ?? 0,
    }),
    on: pricing.on,
    unitNet: manual?.nominal ?? resolved.unitNet,
    unitCode: resolved.snapshot.unit.code,
    source: resolved.snapshot.source,
    ...(scope && { scope }),
    tier: resolved.snapshot.tier,
    requiresOverride: Boolean(
      manual && (resolved.managed || resolved.belowFloor),
    ),
  };
  return { applied, snapshot: resolved.snapshot };
}

export async function previewOrderDraftPrices(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<OrderDraftPricePreviewView> {
  await requireModule(tx, s);
  const { customerId, currency, lines } =
    orderDraftPricePreviewInput.parse(raw);
  const { partner } = await readOrderDraftCustomer(tx, s, customerId);
  const pricing = context(partner.id, currency);
  const canonical = await Promise.all(
    lines.map(async (line) => ({
      ...line,
      unitCode: (await resolveSalesUnitSnapshot(tx, s, line, line)).unitCode,
    })),
  );
  const quotes = await quoteLines(tx, s, pricing, canonical);
  const mayOverride = canonical.some(
    ({ manualUnitNet }) => manualUnitNet !== undefined,
  )
    ? await approvalPermission(s)
    : false;
  return {
    lines: canonical.map((line, index): PublicQuote => {
      const quote = quotes[index]!;
      const review = reviewedPrice(line, pricing, quote);
      if (review?.applied.requiresOverride && !mayOverride) {
        return {
          id: line.id,
          status: "approval_required",
          reason: "ORDER_PRICE_OVERRIDE_REQUIRED",
          managed: true,
        };
      }
      if (review) return { id: line.id, status: "resolved", ...review.applied };
      if (quote.status === "resolved")
        throw new DomainError("ORDER_PRICE_REVIEW_INVALID", 422);
      return {
        id: line.id,
        status: quote.status,
        reason: quote.reason,
        managed: quote.managed,
      };
    }),
  };
}

function unchangedCommercialLine(line: StoredLine, prior: StoredLine) {
  return (
    line.unitNet === prior.unitNet &&
    salesQuantityDecimal(line.quantity) ===
      salesQuantityDecimal(prior.quantity) &&
    line.taxBasisPoints === prior.taxBasisPoints &&
    (line.discountBasisPoints ?? 0) === (prior.discountBasisPoints ?? 0) &&
    line.unit === prior.unit &&
    (line.unitCode ?? line.unitSnapshot?.unitCode) ===
      (prior.unitCode ?? prior.unitSnapshot?.unitCode)
  );
}

/** Validate changes in the native draft transaction and retain the evidence for unchanged commercial inputs. */
export async function pinOrderDraftPrices(
  tx: DbTx,
  s: Scope,
  {
    partnerId,
    currency,
    keepPrior,
  }: Omit<PriceContext, "on"> & { keepPrior: boolean },
  lines: readonly DraftOrderPricingLine[],
): Promise<StoredLine[]> {
  const pricing = context(partnerId, currency);
  const check: {
    entry: DraftOrderPricingLine;
    quoteLine: PreviewLine;
    index: number;
  }[] = [];
  const result = lines.map(({ line }) => line);
  for (const [index, entry] of lines.entries()) {
    const { line, prior, selection } = entry;
    if (!line.articleId && !line.itemId) {
      if (selection) throw new DomainError("ORDER_PRICE_REVIEW_INVALID", 422);
      continue;
    }
    if (
      !selection &&
      keepPrior &&
      prior &&
      unchangedCommercialLine(line, prior)
    ) {
      if (prior.priceEvidence)
        result[index] = { ...line, priceEvidence: prior.priceEvidence };
      continue;
    }
    const {
      id,
      articleId,
      itemId,
      unit,
      setLocation,
      quantity,
      taxBasisPoints,
      discountBasisPoints,
    } = line;
    check.push({
      entry,
      index,
      quoteLine: {
        id,
        articleId,
        itemId,
        unit,
        setLocation,
        quantity,
        taxBasisPoints,
        discountBasisPoints,
        unitCode: line.unitSnapshot?.unitCode ?? line.unitCode ?? unit,
        ...(selection &&
          (selection.source === "manual" || selection.overrideReason) && {
            manualUnitNet: line.unitNet,
          }),
      },
    });
  }
  if (!check.length) return result;
  const quotes = await quoteLines(
    tx,
    s,
    pricing,
    check.map(({ quoteLine }) => quoteLine),
  );
  let canOverride: Promise<boolean> | undefined;
  for (const [quoteIndex, { entry, index, quoteLine }] of check.entries()) {
    const quote = quotes[quoteIndex]!;
    const { line, selection } = entry;
    if (!selection) {
      if (
        entry.prior?.priceEvidence ||
        quote.managed ||
        quote.status === "resolved" ||
        quote.status === "approval_required"
      )
        throw new DomainError("ORDER_PRICE_QUOTE_REQUIRED", 409);
      continue;
    }
    const review = reviewedPrice(quoteLine, pricing, quote);
    if (
      !review ||
      review.applied.fingerprint !== selection.fingerprint ||
      review.applied.unitNet !== line.unitNet ||
      (review.applied.source === "price_book" &&
        (line.discountBasisPoints ?? 0) !== 0)
    )
      throw new DomainError("ORDER_PRICE_VERSION_CONFLICT", 409);
    if (review.applied.requiresOverride) {
      canOverride ??= approvalPermission(s);
      if (!(await canOverride))
        throw new DomainError("ORDER_PRICE_OVERRIDE_FORBIDDEN", 403);
      if (!selection.overrideReason)
        throw new DomainError("ORDER_PRICE_OVERRIDE_REASON_REQUIRED", 422);
    }
    const { priceSource: _previousSource, ...pricedLine } = line;
    result[index] = {
      ...pricedLine,
      ...(review.applied.source === "manual" && {
        priceSource: "manual" as const,
      }),
      priceEvidence: {
        ...review,
        ...(review.applied.requiresOverride && {
          override: { userId: s.userId, reason: selection.overrideReason! },
        }),
      },
    };
  }
  return result;
}
