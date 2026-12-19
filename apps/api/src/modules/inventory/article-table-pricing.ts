import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  articleCalculationPriceColumns,
  articlePurchasePriceColumns,
  articleSalesPriceColumns,
  type ArticlePriceCells,
} from "../../../../../packages/schemas/src/inventory-table-pricing.ts";
import { articleListTable } from "../../../../../packages/studio/src/table-references.ts";
import { allowedDefinition } from "../../platform/studio/table-routes.ts";
import { articleTablePriceContributions } from "../../platform/modules/contributions.ts";
import type { ArticleTableSalesPrices, TablePriceContext } from "../../platform/modules/article-table-pricing.ts";
import type { ArticleQuery } from "./article-schemas.ts";
import { readEffectiveSetCostComponents } from "./bundles.ts";
import { effectiveBaseUnit } from "./units.ts";

const purchasingBases = {
  purchasePreferredNet: "preferred",
  purchaseLastNet: "lastActual",
  purchaseAverageNet: "weightedAverage",
} as const;

/** The native article search owns paging and all aggregate counts. Pricing can
 * only decorate visible, authorized concrete rows from that page. */
export async function readArticlePagePrices(
  tx: DbTx,
  scope: Scope,
  articles: readonly { id: string }[],
  query: ArticleQuery,
  projectDay: string,
) {
  if (!query.pricingColumns?.length) return null;
  const definition = await allowedDefinition(tx, scope, articleListTable);
  const projected = new Set(definition?.columns.map(({ id }) => id));
  const allowed = new Set(query.pricingColumns.filter((id) => projected.has(id)));
  if (!allowed.size) return null;

  const on = query.priceOn ?? projectDay;
  const currency = query.priceCurrency ?? "EUR";
  const articleIds = articles.map(({ id }) => id);
  const needPurchase = articlePurchasePriceColumns.some((id) => allowed.has(id));
  const needCalculation = articleCalculationPriceColumns.some((id) => allowed.has(id));
  const needStandard = needCalculation || articleSalesPriceColumns.some(
    (id) => id !== "selectedListNet" && allowed.has(id),
  );
  const needList = allowed.has("selectedListNet");
  const { salesPrices, purchasePrices } = articleTablePriceContributions();
  const [sales, base] = await Promise.all([
    salesPrices && (needStandard || needList)
      ? salesPrices.read(tx, scope, articleIds, {
          on,
          currency,
          readStandard: needStandard,
          readList: needList,
          listId: query.priceListId,
          taxBasisPoints: allowed.has("saleGross") ? query.priceTaxBasisPoints : undefined,
        })
      : null,
    (needPurchase || needCalculation) && articleIds.length
      ? tx.inventoryArticle.findMany({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: { in: articleIds },
          },
          select: { id: true, baseUnitCode: true, unit: true, articleType: true },
        })
      : [],
  ]);
  const requests = base.flatMap((article) => {
    const baseUnitCode = effectiveBaseUnit(article);
    return baseUnitCode === null
      ? []
      : [{ articleId: article.id, baseUnitCode, quantity: "1", bundle: article.articleType === "bundle" }];
  });
  const bases = articlePurchasePriceColumns.filter((id) => allowed.has(id));
  const [purchases, metrics] = await Promise.all([
    purchasePrices && requests.length ? Promise.all(bases.map(async (id) => ({
      id,
      costs: await purchasePrices(tx, scope, requests, {
        currency, on, basis: purchasingBases[id],
      }),
    }))) : [],
    needCalculation && requests.length && sales && salesPrices
      ? calculate(tx, scope, salesPrices, requests, sales.rows, { on, currency })
      : null,
  ]);

  const rows = new Map(articles.map(({ id }) => {
    const values: ArticlePriceCells = { ...sales?.rows.get(id), ...metrics?.get(id) };
    for (const id of bases) values[id] = null;
    for (const { id: column, costs } of purchases) {
      values[column] = costs.get(id) ?? null;
    }
    const cells = Object.fromEntries([...allowed].map((column) => [column, values[column]]));
    return [id, cells] as const;
  }));
  return {
    pricing: { on, currency, ...(sales?.listStatus && { listStatus: sales.listStatus }) },
    rows,
  };
}

async function calculate(
  tx: DbTx,
  scope: Scope,
  salesPrices: ArticleTableSalesPrices,
  requests: readonly { articleId: string; baseUnitCode: string; bundle: boolean }[],
  sales: ReadonlyMap<string, ArticlePriceCells>,
  context: TablePriceContext,
) {
  const components = await readEffectiveSetCostComponents(
    tx, scope,
    requests.filter(({ bundle }) => bundle).map(({ articleId }) => articleId),
    context.on,
  );
  return salesPrices.calculate(tx, scope, requests.map(({ bundle, ...article }) => ({
    ...article,
    ...(bundle && { components: components.get(article.articleId) ?? null }),
  })), sales, context);
}
