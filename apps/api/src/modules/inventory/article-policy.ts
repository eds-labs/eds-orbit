export const inventoryArticleTypes = [
  "stock",
  "packaging",
  "service",
  "bundle",
] as const;
export const inventoryArticleLifecycles = [
  "draft",
  "active",
  "discontinued",
  "inactive",
  "archived",
] as const;
export const inventoryStockModes = ["tracked", "none"] as const;
export const inventoryArticleConditions = [
  "unknown",
  "new",
  "used",
  "b-stock",
  "refurbished",
  "display",
] as const;

export type InventoryLifecycle = (typeof inventoryArticleLifecycles)[number];
export type ArticleOperatingFields = {
  articleType: string;
  lifecycle: string;
  salesEnabled: boolean;
  purchasingEnabled: boolean;
  stockMode: string;
};

const supported = new Set<string>(inventoryArticleTypes);
export const commercialArticleLifecycles = ["active", "discontinued"] as const;
const commercialLifecycles = new Set<string>(commercialArticleLifecycles);
const transitions: Record<InventoryLifecycle, readonly InventoryLifecycle[]> = {
  draft: ["active", "archived"],
  active: ["discontinued", "inactive", "archived"],
  discontinued: ["active", "inactive", "archived"],
  inactive: ["active", "archived"],
  archived: ["inactive"],
};

export function canTransitionArticle(
  from: InventoryLifecycle,
  to: InventoryLifecycle,
) {
  return transitions[from].includes(to);
}

/** Physical capability persists for authorised fulfilment and history corrections. */
export function canTrackStock(
  article: Pick<ArticleOperatingFields, "articleType" | "stockMode">,
) {
  return (
    article.stockMode === "tracked" &&
    (article.articleType === "stock" || article.articleType === "packaging")
  );
}

/** Named decisions for starting new regular operations on an article. */
export function articleOperations(article: ArticleOperatingFields) {
  const available =
    supported.has(article.articleType) &&
    commercialLifecycles.has(article.lifecycle);
  const unavailable = available ? null : "ARTICLE_NOT_OPERATIONAL";
  return {
    sale:
      unavailable ?? (article.salesEnabled ? null : "ARTICLE_SALE_DISABLED"),
    purchase:
      unavailable ??
      (article.articleType !== "bundle" &&
      article.purchasingEnabled &&
      article.lifecycle !== "discontinued"
        ? null
        : "ARTICLE_PURCHASE_DISABLED"),
    stock:
      unavailable ?? (canTrackStock(article) ? null : "ARTICLE_STOCK_DISABLED"),
  };
}
