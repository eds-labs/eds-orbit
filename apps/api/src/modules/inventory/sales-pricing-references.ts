import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import { requireInventoryAccess } from "./service.ts";
import { effectiveBaseUnit, readUnit } from "./units.ts";

export type PricingUnit = {
  code: string;
  numerator: string;
  denominator: string;
};
/** Article price histories are readable after the article is retired. */
export async function assertArticlePricingReference(tx: DbTx, scope: Scope, id: string) {
  await requireInventoryAccess(tx, scope);
  const article = await tx.inventoryArticle.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id },
    select: { id: true },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
}

const variantGroupSelect = {
  id: true,
  code: true,
  name: true,
  baseUnitCode: true,
  version: true,
  active: true,
} as const;

export async function salesPricingVariantGroups(
  tx: DbTx,
  s: Scope,
  groupIds: readonly string[],
) {
  if (!groupIds.length) return [];
  await requireInventoryAccess(tx, s);
  return tx.inventoryVariantGroup.findMany({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id: { in: [...groupIds] } },
    select: variantGroupSelect,
  });
}

/** Retired variants retain their Inventory-owned identity for Sales history reads. */
export async function readSalesPricingVariantGroup(
  tx: DbTx,
  s: Scope,
  articleId: string,
) {
  await assertArticlePricingReference(tx, s, articleId);
  const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
  const membership = await tx.inventoryVariant.findFirst({
    where: { ...scope, articleId },
    select: { groupId: true },
  });
  return membership ? tx.inventoryVariantGroup.findFirst({
    where: { ...scope, id: membership.groupId },
    select: variantGroupSelect,
  }) : null;
}

export type PricingVariantGroup = Awaited<ReturnType<typeof salesPricingVariantGroups>>[number];

export type PricingArticle = {
  id: string;
  version: number;
  sku: string;
  name: string;
  baseUnit: string;
  nativeUnit: string;
  units: PricingUnit[];
  taxClassId: string | null;
  variantGroup?: PricingVariantGroup;
};

/** Resolves only eligible concrete articles; the caller must authorize its Sales operation separately. */
export async function salesPricingArticles(
  tx: DbTx,
  s: Scope,
  references: readonly { articleId?: string; itemId?: string }[],
): Promise<(PricingArticle | null)[]> {
  if (references.length === 0) return [];
  if (references.length > 50)
    throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
  await requireInventoryAccess(tx, s);
  const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
  const stockIds = [
    ...new Set(references.flatMap(({ itemId }) => (itemId ? [itemId] : []))),
  ];
  const positions =
    stockIds.length === 0
      ? []
      : await tx.financeStockItem.findMany({
          where: { ...scope, id: { in: stockIds } },
          select: { id: true, articleId: true, unit: true },
        });
  const stock = new Map(positions.map((position) => [position.id, position]));
  const ids = [
    ...new Set(
      references.flatMap(({ articleId, itemId }) => {
        const id = itemId ? stock.get(itemId)?.articleId : articleId;
        return id ? [id] : [];
      }),
    ),
  ];
  if (!ids.length) return references.map(() => null);
  const [articles, assigned, variants] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...scope, id: { in: ids } },
      select: {
        id: true,
        version: true,
        sku: true,
        name: true,
        unit: true,
        baseUnitCode: true,
        taxClassId: true,
        articleType: true,
        lifecycle: true,
        salesEnabled: true,
        purchasingEnabled: true,
        stockMode: true,
      },
    }),
    tx.inventoryArticleUnit.findMany({
      where: { ...scope, articleId: { in: ids }, roles: { has: "sale" } },
      orderBy: { unitCode: "asc" },
      select: {
        articleId: true,
        unitCode: true,
        numerator: true,
        denominator: true,
      },
    }),
    tx.inventoryVariant.findMany({
      where: { ...scope, articleId: { in: ids } },
      select: { articleId: true, groupId: true },
    }),
  ]);
  const groups = await salesPricingVariantGroups(
    tx, s, [...new Set(variants.map(({ groupId }) => groupId))],
  );
  const byGroup = new Map(groups.map((group) => [group.id, group]));
  const variantByArticle = new Map(
    variants.map(({ articleId, groupId }) => [articleId, byGroup.get(groupId)]),
  );
  const unitsByArticle = new Map<string, PricingUnit[]>();
  for (const { articleId, unitCode, numerator, denominator } of assigned) {
    const units = unitsByArticle.get(articleId) ?? [];
    units.push({ code: unitCode, numerator, denominator });
    unitsByArticle.set(articleId, units);
  }
  const eligible = new Map(
    articles
      .filter((article) => !articleOperations(article).sale)
      .map((article) => [article.id, article]),
  );
  return references.map(({ articleId, itemId }) => {
    const position = itemId ? stock.get(itemId) : undefined;
    if (
      itemId &&
      (!position || (articleId && articleId !== position.articleId))
    )
      return null;
    const id = position?.articleId ?? articleId;
    const article = id && eligible.get(id);
    if (!article) return null;
    const baseUnit = effectiveBaseUnit(article);
    if (!baseUnit) return null;
    const units = [
      { code: baseUnit, numerator: "1", denominator: "1" },
      ...(unitsByArticle.get(article.id) ?? []),
    ];
    const variantGroup = variantByArticle.get(article.id);
    const stockUnit = position?.unit;
    const nativeUnit =
      stockUnit && stockUnit !== article.unit
        ? units.some(({ code }) => code === stockUnit)
          ? stockUnit
          : null
        : baseUnit;
    return nativeUnit
      ? {
          id: article.id,
          version: article.version,
          sku: article.sku,
          name: article.name,
          taxClassId: article.taxClassId,
          baseUnit,
          nativeUnit,
          units,
          ...(variantGroup && { variantGroup }),
        }
      : null;
  });
}

/** Article identities for sale enforcement even when a position is no longer priceable. */
export async function salesPricingStockArticles(
  tx: DbTx,
  s: Scope,
  itemIds: string[],
) {
  if (!itemIds.length) return new Map<string, string>();
  if (itemIds.length > 50)
    throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
  await requireInventoryAccess(tx, s);
  const items = await tx.financeStockItem.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: { in: itemIds },
    },
    select: { id: true, articleId: true },
  });
  return new Map(items.map(({ id, articleId }) => [id, articleId]));
}

/** Validate a matrix unit without materializing a preset or choosing an article. */
export async function requireSalesPricingUnit(
  tx: DbTx,
  s: Scope,
  unitCode: string,
) {
  await requireInventoryAccess(tx, s);
  try {
    await readUnit(tx, s, unitCode);
  } catch (error) {
    if (error instanceof DomainError && error.code === "INVENTORY_UNIT_INVALID")
      throw new DomainError("SALES_PRICE_UNIT_NOT_AVAILABLE", 422);
    throw error;
  }
}
