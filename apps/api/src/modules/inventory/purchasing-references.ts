import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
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
