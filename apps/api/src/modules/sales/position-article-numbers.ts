import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

type CatalogSource = { articleId?: string | null; itemId?: string | null };

/** Project the commercial article number for catalog-backed document positions. */
export async function positionArticleNumbers(
  tx: DbTx,
  s: Scope,
  lines: readonly CatalogSource[],
) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const articleIds = lines.flatMap(({ articleId }) => articleId ? [articleId] : []);
  const itemIds = lines.flatMap(({ itemId }) => itemId ? [itemId] : []);
  const [articles, items] = await Promise.all([
    articleIds.length ? tx.inventoryArticle.findMany({
      where: { ...tenant, id: { in: articleIds } },
      select: { id: true, sku: true },
    }) : [],
    itemIds.length ? tx.financeStockItem.findMany({
      where: { ...tenant, id: { in: itemIds } },
      select: { id: true, sku: true },
    }) : [],
  ]);
  const byArticle = new Map(articles.map(({ id, sku }) => [id, sku]));
  const byItem = new Map(items.map(({ id, sku }) => [id, sku]));
  return ({ articleId, itemId }: CatalogSource) =>
    (articleId ? byArticle.get(articleId) : undefined) ??
    (itemId ? byItem.get(itemId) : undefined);
}
