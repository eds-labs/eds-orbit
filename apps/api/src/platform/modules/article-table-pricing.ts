import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ArticlePagePricing,
  ArticlePriceCells,
} from "../../../../../packages/schemas/src/inventory-table-pricing.ts";

export type TablePriceContext = Pick<ArticlePagePricing, "on" | "currency">;

type CostReference = { articleId: string; baseUnitCode: string };
export type TableCostReference = CostReference & {
  /** null identifies a set without an effective composition. */
  components?: (CostReference & { quantityPerSet: number })[] | null;
};

export type ArticleTableSalesPrices = {
  read(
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
  }>;
  calculate(
    tx: DbTx,
    scope: Scope,
    articles: readonly TableCostReference[],
    sales: ReadonlyMap<string, ArticlePriceCells>,
    context: TablePriceContext,
  ): Promise<Map<string, ArticlePriceCells>>;
};

export type ArticleTablePurchasePrices = (
  tx: DbTx,
  scope: Scope,
  articles: readonly (CostReference & { quantity: string })[],
  context: TablePriceContext & { basis: "preferred" | "lastActual" | "weightedAverage" },
) => Promise<Map<string, string | null>>;
