import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  PurchasePriceUnit,
  SourcePackagingUnit,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { DomainError } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import { requireInventoryAccess } from "./service.ts";
import { articleUnits, effectiveBaseUnit } from "./units.ts";

const fields = { id: true, sku: true, name: true, baseUnitCode: true } as const;
const whereScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

/** Concrete article UUIDs cover variants. Groups and warehouse positions have separate identities. */
export async function purchasingArticleSearch(
  tx: DbTx,
  scope: Scope,
  query: { q?: string; page: number; pageSize: number },
) {
  await requireInventoryAccess(tx, scope);
  const { q, page, pageSize } = query;
  const where = {
    ...whereScope(scope),
    lifecycle: "active",
    purchasingEnabled: true,
    articleType: { in: ["stock", "packaging", "service"] },
    ...(q
      ? {
          OR: [
            { sku: { contains: q, mode: "insensitive" as const } },
            { name: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const items = await tx.inventoryArticle.findMany({
    where,
    select: fields,
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return {
    items,
    total: await tx.inventoryArticle.count({ where }),
    page,
    pageSize,
  };
}

export async function purchasingArticleReferences(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
) {
  await requireInventoryAccess(tx, scope);
  return tx.inventoryArticle.findMany({
    where: { ...whereScope(scope), id: { in: [...articleIds] } },
    select: fields,
  });
}

export async function requirePurchasableArticle(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  await requireInventoryAccess(tx, scope);
  const row = await tx.inventoryArticle.findFirst({
    where: { ...whereScope(scope), id: articleId },
    select: {
      ...fields,
      articleType: true,
      lifecycle: true,
      purchasingEnabled: true,
      salesEnabled: true,
      stockMode: true,
    },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const blocked = articleOperations(row).purchase;
  if (blocked) throw new DomainError(blocked, 409);
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    baseUnitCode: row.baseUnitCode,
  };
}

/** One orderable unit and the exact conversion to the article's base unit, owned by Inventory. */
export async function purchasingPriceUnits(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  await requirePurchasableArticle(tx, scope, articleId);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...whereScope(scope), id: articleId },
    select: { unit: true, baseUnitCode: true },
  });
  const baseUnitCode = article && effectiveBaseUnit(article);
  if (!baseUnitCode) throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
  const units = await articleUnits(tx, scope, articleId);
  return [
    { unitCode: baseUnitCode, baseUnitCode, numerator: "1", denominator: "1" },
    ...units
      .filter(({ roles }) => roles.includes("purchase"))
      .map(({ unitCode, numerator, denominator }) => ({
        unitCode,
        baseUnitCode,
        numerator,
        denominator,
      })),
  ];
}

/** Batch the same native purchase unit selection for calculation components. */
export async function purchasingPriceUnitsBatch(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
) {
  if (!articleIds.length) return new Map<string, PurchasePriceUnit[]>();
  await requireInventoryAccess(tx, scope);
  const where = whereScope(scope);
  const ids = [...new Set(articleIds)];
  const [articles, assigned] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...where, id: { in: ids } },
      select: {
        id: true,
        unit: true,
        baseUnitCode: true,
        articleType: true,
        lifecycle: true,
        purchasingEnabled: true,
        salesEnabled: true,
        stockMode: true,
      },
    }),
    tx.inventoryArticleUnit.findMany({
      where: { ...where, articleId: { in: ids }, roles: { has: "purchase" } },
      orderBy: { unitCode: "asc" },
      select: {
        articleId: true,
        unitCode: true,
        numerator: true,
        denominator: true,
      },
    }),
  ]);
  const result = new Map<string, PurchasePriceUnit[]>();
  const bases = new Map<string, string>();
  for (const article of articles) {
    if (articleOperations(article).purchase) continue;
    const baseUnitCode = effectiveBaseUnit(article);
    if (!baseUnitCode) continue;
    bases.set(article.id, baseUnitCode);
    result.set(article.id, [
      {
        unitCode: baseUnitCode,
        baseUnitCode,
        numerator: "1",
        denominator: "1",
      },
    ]);
  }
  for (const { articleId, unitCode, numerator, denominator } of assigned) {
    const baseUnitCode = bases.get(articleId);
    if (baseUnitCode)
      result
        .get(articleId)!
        .push({ unitCode, baseUnitCode, numerator, denominator });
  }
  return result;
}

/** Current article-specific purchase packages and their exact Inventory ratios. */
export async function purchasingPackagingUnits(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
): Promise<Map<string, SourcePackagingUnit[]>> {
  if (articleIds.length === 0) return new Map();
  await requireInventoryAccess(tx, scope);
  const where = whereScope(scope);
  const ids = [...new Set(articleIds)];
  const [articles, assigned] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...where, id: { in: ids } },
      select: {
        id: true,
        unit: true,
        baseUnitCode: true,
        articleType: true,
        lifecycle: true,
        purchasingEnabled: true,
        salesEnabled: true,
        stockMode: true,
      },
    }),
    tx.inventoryArticleUnit.findMany({
      where: { ...where, articleId: { in: ids }, roles: { has: "purchase" } },
      orderBy: { unitCode: "asc" },
      select: {
        articleId: true,
        unitCode: true,
        numerator: true,
        denominator: true,
      },
    }),
  ]);
  const bases = new Map(
    articles
      .filter((article) => !articleOperations(article).purchase)
      .map((article) => [article.id, effectiveBaseUnit(article)]),
  );
  const codeSet = new Set(assigned.map(({ unitCode }) => unitCode));
  for (const base of bases.values()) if (base) codeSet.add(base);
  if (codeSet.size === 0) return new Map();
  const packages = await tx.inventoryUnit.findMany({
    where: { ...where, dimension: "package", code: { in: [...codeSet] } },
    orderBy: { code: "asc" },
    select: { code: true, label: true },
  });
  const labels = new Map(packages.map(({ code, label }) => [code, label]));
  const result = new Map<string, SourcePackagingUnit[]>();
  for (const [articleId, baseUnitCode] of bases) {
    if (!baseUnitCode) continue;
    const label = labels.get(baseUnitCode);
    if (label)
      result.set(articleId, [
        {
          unitCode: baseUnitCode,
          baseUnitCode,
          numerator: "1",
          denominator: "1",
          label,
        },
      ]);
  }
  for (const { articleId, unitCode, numerator, denominator } of assigned) {
    const baseUnitCode = bases.get(articleId);
    const label = labels.get(unitCode);
    if (!baseUnitCode || !label) continue;
    const items = result.get(articleId) ?? [];
    items.push({ unitCode, baseUnitCode, numerator, denominator, label });
    result.set(articleId, items);
  }
  return result;
}

/** Scoped article identities for the Purchasing price catalog's paginated join. */
export async function purchasingPriceCatalogArticles(
  tx: DbTx,
  scope: Scope,
  filters: { categoryId?: string; itemGroupId?: string } = {},
) {
  await requireInventoryAccess(tx, scope);
  return Prisma.sql`
    SELECT article.id, article.sku, article.name, article."itemGroupId", article.lifecycle
    FROM "InventoryArticle" article
    WHERE article."workspaceId" = ${scope.workspaceId}::uuid
      AND article."projectId" = ${scope.projectId}::uuid
      ${filters.itemGroupId ? Prisma.sql`AND article."itemGroupId" = ${filters.itemGroupId}::uuid` : Prisma.empty}
      ${filters.categoryId ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "InventoryArticleCategory" category
        WHERE (category."workspaceId", category."projectId", category."articleId")
          = (article."workspaceId", article."projectId", article.id)
          AND category."categoryId" = ${filters.categoryId}::uuid
      )` : Prisma.empty}
  `;
}
