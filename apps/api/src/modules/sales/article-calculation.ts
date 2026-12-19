import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SetComposition } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { purchaseQuantity } from "../../../../../packages/schemas/src/purchasing.ts";
import {
  articleCalculationView,
  type ArticleCalculationCost,
  type ArticleCalculationInput,
  type ArticleCalculationView,
} from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import { salesPositiveDecimal } from "../../../../../packages/schemas/src/sales-pricing.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import {
  readArticlePricePreviewTaxRate,
  readSetCompositionForCalculation,
  salesPricingArticles,
  type PricingUnit,
} from "../inventory/contract.ts";
import {
  PRICE_READ,
  readSelectedPurchaseCosts,
  type SelectedPurchaseCost,
} from "../purchasing/contract.ts";
import {
  calculateMetrics,
  proposalAmount,
  roundedProposal,
} from "./article-calculation-math.ts";
import { requireModule } from "./gate.ts";
import {
  CALCULATION_READ,
  CONDITIONS_READ,
  PRICING_READ,
  READ,
} from "./permissions.ts";
import {
  projectPriceQuote,
  quoteSalePrice,
  quoteSalePrices,
  type SalePriceQuote,
} from "./price-quote.ts";
import { roundPrice, type Fraction } from "./pricing-arithmetic.ts";

type CostContext = Pick<
  ArticleCalculationInput,
  "currency" | "on" | "unit" | "quantity" | "costBasis" | "additionalSetCostNet"
>;
type CostView = ArticleCalculationCost;
type SetView = NonNullable<ArticleCalculationView["set"]>;
type Component = SetComposition["components"][number];

export async function authorizeCalculation(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const sales = moduleScope(actor, "sales");
  authorize(sales, READ);
  authorize(sales, PRICING_READ);
  authorize(sales, CALCULATION_READ);
  const purchasing = moduleScope(actor, "purchasing");
  authorize(purchasing, PRICE_READ);
  await assertModuleEnabled(tx, purchasing, "purchasing");
  return sales;
}

function unavailable(
  basis: CostContext["costBasis"],
  reason: string,
): CostView {
  return { status: "unavailable", basis, reason };
}

function scaledQuantity(quantity: string, unit: PricingUnit, factor = 1n) {
  const numerator = decimalToMicros(quantity) * BigInt(unit.numerator) * factor;
  const denominator = BigInt(unit.denominator);
  if (numerator % denominator !== 0n) return null;
  const result = formatMicros(numerator / denominator, 6);
  return purchaseQuantity.safeParse(result).success ? result : null;
}

function amountInSaleUnit(base: bigint, unit: PricingUnit): Fraction {
  return [base * BigInt(unit.numerator), BigInt(unit.denominator)];
}

function costView(
  cost: SelectedPurchaseCost | undefined,
  basis: CostContext["costBasis"],
): CostView {
  if (!cost) return unavailable(basis, "quantity_unrepresentable");
  if (cost.status === "unavailable") {
    const condition = "conditions" in cost ? cost.conditions?.[0] : undefined;
    return unavailable(basis, condition ?? cost.reason);
  }
  return {
    status: "available",
    basis,
    net: cost.net,
    provenance: cost.provenance,
  };
}

async function componentQuotes(
  tx: DbTx,
  scope: Scope,
  components: readonly Component[],
  unit: PricingUnit,
  input: ArticleCalculationInput,
) {
  const requests = [];
  for (const component of components) {
    const quantity = scaledQuantity(
      input.quantity,
      unit,
      BigInt(component.quantityPerSet),
    );
    if (!quantity || !salesPositiveDecimal.safeParse(quantity).success)
      return null;
    requests.push({
      articleId: component.articleId,
      unit: component.baseUnitCode,
      quantity,
      currency: input.currency,
      on: input.on,
      partnerId: input.partnerId,
      channelId: input.channelId,
    });
  }
  const result: SalePriceQuote[] = [];
  for (let i = 0; i < requests.length; i += 50)
    result.push(
      ...(await quoteSalePrices(tx, scope, requests.slice(i, i + 50))),
    );
  return result.every((quote) => quote.status === "resolved") ? result : null;
}

async function costSelection(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  unit: PricingUnit,
  baseUnit: string,
  input: ArticleCalculationInput,
): Promise<{
  cost: CostView;
  exact: Fraction | null;
  set: SetView | null;
  componentSales: Fraction | null;
  componentFingerprints?: string[];
}> {
  const { currency, on, costBasis } = input;
  const selected = { currency, on, basis: costBasis };
  const bundle = await readSetCompositionForCalculation(
    tx,
    scope,
    articleId,
    on,
  );
  const needsQuantity = costBasis === "preferred" || costBasis === "cheapest";
  const quantity = (factor = 1n) =>
    needsQuantity ? scaledQuantity(input.quantity, unit, factor) : "1";
  if (!bundle) {
    if (
      input.additionalSetCostNet !== undefined ||
      input.strategy?.kind === "componentSales"
    )
      throw new DomainError("SALES_CALCULATION_SET_REQUIRED", 422);
    const requested = quantity();
    const chosen = requested
      ? (
          await readSelectedPurchaseCosts(
            tx,
            scope,
            [{ articleId, baseUnitCode: baseUnit, quantity: requested }],
            selected,
          )
        ).get(articleId)
      : undefined;
    const cost = costView(chosen, costBasis);
    const exact =
      cost.status === "available"
        ? amountInSaleUnit(decimalToMicros(cost.net), unit)
        : null;
    if (exact && cost.status === "available")
      cost.net = formatMicros(roundPrice(exact, 6), 6);
    return { cost, exact, set: null, componentSales: null };
  }

  const composition = bundle.composition;
  const components = composition?.components ?? [];
  const [costs, saleQuotes] = await Promise.all([
    readSelectedPurchaseCosts(
      tx,
      scope,
      components.flatMap((component) => {
        const requested = quantity(BigInt(component.quantityPerSet));
        return requested ? [{ ...component, quantity: requested }] : [];
      }),
      selected,
    ),
    input.strategy?.kind === "componentSales" && components.length > 0
      ? componentQuotes(tx, scope, components, unit, input)
      : null,
  ]);
  let setCost = decimalToMicros(input.additionalSetCostNet ?? "0");
  let setSale = 0n;
  let incomplete = components.length === 0;
  const rows = components.map((component, index) => {
    const amount = costView(costs.get(component.articleId), costBasis);
    const count = BigInt(component.quantityPerSet);
    const quote = saleQuotes?.[index];
    if (quote?.status === "resolved")
      setSale += decimalToMicros(quote.unitNet) * count;
    const line =
      amount.status === "available"
        ? decimalToMicros(amount.net) * count
        : null;
    if (line === null) incomplete = true;
    else setCost += line;
    return {
      ...component,
      cost: amount,
      lineCostNet: line === null ? null : formatMicros(line, 6),
    };
  });
  const exact = incomplete ? null : amountInSaleUnit(setCost, unit);
  const componentSales = saleQuotes && amountInSaleUnit(setSale, unit);
  return {
    cost: exact
      ? {
          status: "available",
          basis: costBasis,
          net: formatMicros(roundPrice(exact, 6), 6),
        }
      : unavailable(
          costBasis,
          composition ? "incomplete_components" : "no_effective_bom",
        ),
    exact,
    set: {
      versionId: composition?.versionId ?? null,
      version: composition?.version ?? null,
      additionalNet: input.additionalSetCostNet ?? "0",
      componentSalesNet: componentSales
        ? formatMicros(
            roundPrice(componentSales, CURRENCY_DECIMALS[currency]),
            CURRENCY_DECIMALS[currency],
          )
        : null,
      components: rows,
    },
    componentSales,
    componentFingerprints: saleQuotes?.flatMap((quote) =>
      quote.status === "resolved" ? [quote.fingerprint] : [],
    ),
  };
}

async function calculationArticle(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  unitCode?: string,
) {
  const [article] = await salesPricingArticles(tx, scope, [{ articleId }]);
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const unit = article.units.find(
    ({ code }) => code === (unitCode ?? article.nativeUnit),
  );
  if (!unit) throw new DomainError("SALES_PRICE_UNIT_NOT_AVAILABLE", 422);
  return { article, unit };
}

export async function readArticleCalculationCost(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: CostContext,
) {
  await authorizeCalculation(tx, scope);
  const { article, unit } = await calculationArticle(
    tx,
    scope,
    articleId,
    input.unit,
  );
  const { cost, exact } = await costSelection(
    tx,
    scope,
    articleId,
    unit,
    article.baseUnit,
    input,
  );
  return { cost, exact };
}

export async function previewArticleCalculation(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleCalculationInput,
): Promise<ArticleCalculationView> {
  const sales = await authorizeCalculation(tx, scope);
  const { article, unit } = await calculationArticle(
    tx,
    sales,
    articleId,
    input.unit,
  );
  const {
    quantity,
    on,
    currency,
    partnerId,
    channelId,
    manualTaxBasisPoints,
    strategy,
    rounding,
  } = input;
  const configuredTaxBasisPoints = manualTaxBasisPoints === undefined
    ? await readArticlePricePreviewTaxRate(tx, sales, article.taxClassId)
    : null;
  const pricePreviewTaxBasisPoints = manualTaxBasisPoints ?? configuredTaxBasisPoints ?? undefined;
  const decimals = CURRENCY_DECIMALS[currency];
  const quoteInput = {
    articleId,
    unit: unit.code,
    quantity,
    on,
    currency,
    partnerId,
    channelId,
    manualTaxBasisPoints: pricePreviewTaxBasisPoints,
  };
  const [current, costs] = await Promise.all([
    quoteSalePrice(tx, sales, quoteInput),
    costSelection(tx, sales, article.id, unit, article.baseUnit, input),
  ]);
  const { cost, exact, set, componentSales } = costs;
  const quote = projectPriceQuote(current, can(sales, CONDITIONS_READ));
  const resultQuote =
    quote.status === "resolved"
      ? { status: quote.status, fingerprint: quote.fingerprint }
      : quote;
  const sale =
    quote.status === "resolved"
      ? {
          net: quote.unitNet,
          gross: quote.unitGross,
          referenceNet:
            quote.referenceNet ??
            (unit.code === article.baseUnit
              ? { unit: article.baseUnit, net: quote.unitNet }
              : null),
          tax:
            pricePreviewTaxBasisPoints === undefined
              ? null
              : {
                  classId: article.taxClassId,
                  source: manualTaxBasisPoints === undefined ? "article_class" : "manual",
                  basisPoints: pricePreviewTaxBasisPoints,
                },
        }
      : { net: null, gross: null, referenceNet: null, tax: null };
  const target = strategy && proposalAmount(strategy, exact, componentSales);
  const proposalNet = target
    ? roundedProposal(target, decimals, rounding)
    : null;
  let proposal: ArticleCalculationView["proposal"] = null;
  let proposalQuote: SalePriceQuote | null = null;
  if (strategy && target && proposalNet !== null) {
    const net = formatMicros(proposalNet, decimals);
    const nativeAmount = salesPositiveDecimal.safeParse(net).success;
    if (nativeAmount)
      proposalQuote = await quoteSalePrice(tx, sales, {
        ...quoteInput,
        manualUnitNet: net,
      });
    const check =
      proposalQuote &&
      projectPriceQuote(proposalQuote, can(sales, CONDITIONS_READ));
    const reason = !nativeAmount
      ? proposalNet === 0n
        ? "NON_POSITIVE_SALE_PRICE"
        : "SALES_PRICE_OUT_OF_RANGE"
      : check && check.status !== "resolved"
        ? check.reason
        : undefined;
    const unrounded = roundPrice(target, 6);
    proposal = {
      status: reason ? "blocked" : "ready",
      unroundedNet: formatMicros(unrounded, 6),
      net,
      roundingDeltaNet: formatMicros(proposalNet - unrounded, 6),
      ...(reason && { reason }),
    };
  } else if (strategy) {
    proposal = {
      status: "unavailable",
      reason:
        strategy.kind === "componentSales"
          ? "incomplete_component_sales"
          : "cost_unavailable",
    };
  }
  const metrics = calculateMetrics(
    strategy
      ? proposalNet
      : sale.net === null
        ? null
        : decimalToMicros(sale.net),
    exact,
    input.variableCostNet,
    decimals,
    strategy ? "proposal" : "current",
  );
  const view = {
    articleId,
    context: { quantity, on, currency, unit: unit.code },
    quote: resultQuote,
    sale,
    cost,
    metrics,
    proposal,
    set,
  };
  return articleCalculationView.parse({
    ...view,
    fingerprint: hash({
      workspaceId: sales.workspaceId,
      projectId: sales.projectId,
      articleVersion: article.version,
      input,
      view,
      checkedProposal: proposalQuote?.fingerprint ?? null,
      exactCost: exact?.map(String),
      componentFingerprints: costs.componentFingerprints,
    }),
  });
}
