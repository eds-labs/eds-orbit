import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { decimalToMicros, formatMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ArticlePagePricing,
  ArticlePriceCells,
} from "../../../../../packages/schemas/src/inventory-table-pricing.ts";
import type { ArticleTableSalesPrices, TableCostReference, TablePriceContext } from "../../platform/modules/article-table-pricing.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import { readSelectedPurchaseCosts } from "../purchasing/contract.ts";
import { authorizeCalculation } from "./article-calculation.ts";
import { calculateMetrics } from "./article-calculation-math.ts";
import { requireModule } from "./gate.ts";
import { PRICING_READ } from "./permissions.ts";
import { quoteSalePrices, type SalePriceQuote, type SalePriceInput } from "./price-quote.ts";
import { listAt } from "./pricing-store.ts";

const batchSize = 50;
async function catalogQuotes(tx: DbTx, scope: Scope, requests: SalePriceInput[]) {
  const result = [];
  for (let offset = 0; offset < requests.length; offset += batchSize) {
    result.push(...await quoteSalePrices(
      tx,
      scope,
      requests.slice(offset, offset + batchSize),
      { checkUnavailablePolicy: false },
    ));
  }
  return result;
}

function amount(quote: SalePriceQuote) {
  if (quote.status === "resolved") return quote;
  // The below-floor candidate is an internal catalog value and retains its
  // separate approval status. It cannot be used to approve or place a sale.
  if (quote.status === "approval_required") return quote.candidate;
  return undefined;
}

async function readSalesArticleTablePrices(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
  context: TablePriceContext & {
    readStandard: boolean;
    readList: boolean;
    listId?: string | undefined;
    taxBasisPoints?: number | undefined;
  },
): Promise<{
  rows: Map<string, ArticlePriceCells>;
  listStatus?: ArticlePagePricing["listStatus"];
}> {
  if (articleIds.length > 100)
    throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
  await requireModule(tx, scope);
  const actor = await actorScope(scope.workspaceId, scope.projectId, scope.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const sales = moduleScope(actor, "sales");
  authorize(sales, PRICING_READ);
  const { on, currency, listId, taxBasisPoints, readStandard, readList } = context;
  let listStatus: ArticlePagePricing["listStatus"];
  if (readList) {
    if (!listId) {
      listStatus = "not_selected";
    } else {
      const current = await listAt(tx, sales, listId);
      const effective = current && !current.archived ? await listAt(tx, sales, listId, on) : null;
      listStatus = !current ? "missing" : current.archived ? "archived"
        : effective?.currency === currency ? "available" : "unavailable";
    }
  }
  const inputs = articleIds.map((articleId) => ({
    articleId,
    quantity: "1",
    on,
    currency,
    ...(taxBasisPoints === undefined ? {} : { manualTaxBasisPoints: taxBasisPoints }),
  }));
  const [standard, selected] = await Promise.all([
    readStandard ? catalogQuotes(tx, sales, inputs) : [],
    listStatus === "available" && listId
      ? catalogQuotes(tx, sales, inputs.map((input) => ({ ...input, listId })))
      : [],
  ]);
  const rows = new Map(articleIds.map((id, index) => {
    const current = standard[index];
    const value = current && amount(current);
    const selection = selected[index];
    return [id, {
      ...(current && {
        saleNet: value?.unitNet ?? null,
        saleGross: value?.unitGross ?? null,
        retailNet: value?.retailNet?.net ?? null,
        floorNet: value?.floorNet ?? null,
        priceStatus: current.status,
        priceSource: value ? (value.snapshot.policy === "orbit-sales-pricing-v2" && value.snapshot.derivation?.length ? "derived" : value.snapshot.list ? "list" : "standard") : null,
      }),
      ...(readList && { selectedListNet: selection ? amount(selection)?.unitNet ?? null : null }),
    } satisfies ArticlePriceCells] as const;
  }));
  return { rows, listStatus };
}

type CostReference = Pick<TableCostReference, "articleId" | "baseUnitCode">;

async function readSalesArticleTableCalculation(
  tx: DbTx,
  scope: Scope,
  articles: readonly TableCostReference[],
  sales: ReadonlyMap<string, ArticlePriceCells>,
  context: TablePriceContext,
) {
  await authorizeCalculation(tx, scope);
  const references = new Map(
    articles.flatMap<CostReference>((entry) => entry.components === undefined ? [entry] : (entry.components ?? []))
      .map(({ articleId, baseUnitCode }) => [`${articleId}:${baseUnitCode}`, { articleId, baseUnitCode }] as const),
  );
  const items = [...references];
  const costs = new Map<string, string>();
  // The cost contract is bounded to 100 concrete references per batch, and
  // indexes one result per article. Group distinct unit references separately.
  while (items.length) {
    const batch = new Map<string, typeof items[number]>();
    for (let index = 0; index < items.length && batch.size < 100;) {
      const next = items[index]!;
      if (batch.has(next[1].articleId)) {
        index += 1;
      } else {
        batch.set(next[1].articleId, next);
        items.splice(index, 1);
      }
    }
    const selected = await readSelectedPurchaseCosts(
      tx, scope,
      [...batch.values()].map(([, article]) => ({ ...article, quantity: "1" })),
      { ...context, basis: "manual" },
    );
    for (const [articleId, [key]] of batch) {
      const value = selected.get(articleId);
      if (value?.status === "available") costs.set(key, value.net);
    }
  }
  function manual({ articleId, baseUnitCode }: CostReference) {
    const value = costs.get(`${articleId}:${baseUnitCode}`);
    return value === undefined ? null : decimalToMicros(value);
  }
  return new Map(articles.map((article) => {
    const net = sales.get(article.articleId)?.saleNet;
    let cost = article.components === undefined ? manual(article) : null;
    if (article.components?.length) {
      const amounts = article.components.map((component) => {
        const value = manual(component);
        return value === null ? null : value * BigInt(component.quantityPerSet);
      });
      if (amounts.every((value) => value !== null))
        cost = amounts.reduce((sum, value) => sum + value, 0n);
    }
    const metrics = calculateMetrics(
      net == null ? null : decimalToMicros(net),
      cost === null ? null : [cost, 1n],
      undefined,
      CURRENCY_DECIMALS[context.currency],
      "current",
    );
    return [article.articleId, {
      calculationCostNet: cost === null ? null : formatMicros(cost, 6),
      grossProfitNet: metrics.grossProfitNet,
      marginPercent: metrics.marginPercent,
      contributionNet: metrics.contributionNet,
    } satisfies ArticlePriceCells] as const;
  }));
}

export const articleTableSalesPrices: ArticleTableSalesPrices = {
  read: readSalesArticleTablePrices,
  calculate: readSalesArticleTableCalculation,
};
