import { authorizedOrderIntake } from "../../platform/tenancy/order-intake.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import {
  COMMERCE_PRICING_READ, requireApiScope, type ApiPrincipal,
} from "../../platform/api-keys/keys.ts";
import { articleOperations } from "./article-policy.ts";
import { requireModule } from "./gate.ts";
import { requireInventoryAccess } from "./service.ts";
import { effectiveBaseUnit, readUnit } from "./units.ts";

/** A predicate over the owning Inventory projections, correlated to a scoped price subject. */
export async function salesPricingSubjectFilter(
  tx: DbTx,
  s: Scope,
  references: { articleId: Prisma.Sql; variantGroupId: Prisma.Sql },
  filter: {
    q?: string | undefined;
    categoryId?: string | undefined;
    itemGroupId?: string | undefined;
  },
) {
  const { q, categoryId, itemGroupId } = filter;
  if (!q && !categoryId && !itemGroupId) return Prisma.empty;
  await requireInventoryAccess(tx, s);
  const scope = (workspace: Prisma.Sql, project: Prisma.Sql) =>
    Prisma.sql`${workspace} = ${s.workspaceId}::uuid AND ${project} = ${s.projectId}::uuid`;
  const categoryMatch = categoryId
    ? Prisma.sql`AND EXISTS (
        WITH RECURSIVE selected(id) AS (
          SELECT category.id FROM "InventoryCategory" category
          WHERE ${scope(Prisma.sql`category."workspaceId"`, Prisma.sql`category."projectId"`)}
            AND category.id = ${categoryId}::uuid
          UNION
          SELECT child.id FROM "InventoryCategory" child
          JOIN selected ON child."parentId" = selected.id
          WHERE ${scope(Prisma.sql`child."workspaceId"`, Prisma.sql`child."projectId"`)}
        )
        SELECT 1 FROM "InventoryEffectiveArticleCategory" category
        JOIN selected ON category."categoryId" = selected.id
        WHERE (category."workspaceId", category."projectId", category."articleId") =
          (article."workspaceId", article."projectId", article.id)
      )`
    : Prisma.empty;
  const itemGroupMatch = itemGroupId
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "InventoryEffectiveArticleMaster" master
        WHERE (master."workspaceId", master."projectId", master."articleId") =
          (article."workspaceId", article."projectId", article.id)
          AND master."itemGroupId" = ${itemGroupId}::uuid
      )`
    : Prisma.empty;
  const search = q
    ? Prisma.sql`AND (
        strpos(lower(article.sku), lower(${q})) > 0
        OR strpos(lower(article.name), lower(${q})) > 0
      )`
    : Prisma.empty;
  const templateSearch =
    q && !categoryId && !itemGroupId
      ? Prisma.sql`OR EXISTS (
        SELECT 1 FROM "InventoryVariantGroup" variant
        WHERE ${scope(Prisma.sql`variant."workspaceId"`, Prisma.sql`variant."projectId"`)}
          AND variant.id = ${references.variantGroupId}
          AND (strpos(lower(variant.code), lower(${q})) > 0
            OR strpos(lower(variant.name), lower(${q})) > 0)
      )`
      : Prisma.empty;
  return Prisma.sql`AND (
      EXISTS (
        SELECT 1 FROM "InventoryArticle" article
        WHERE ${scope(Prisma.sql`article."workspaceId"`, Prisma.sql`article."projectId"`)}
          AND article.id = ${references.articleId}
          ${search} ${categoryMatch} ${itemGroupMatch}
      )
      ${templateSearch}
    )`;
}

export type PricingUnit = {
  code: string;
  numerator: string;
  denominator: string;
};
/** Article price histories are readable after the article is retired. */
export async function assertArticlePricingReference(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  await requireInventoryAccess(tx, scope);
  const article = await tx.inventoryArticle.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id },
    select: { id: true },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
}

/** Price-maintenance context is available independently of order eligibility. */
export async function articlePriceMaintenanceReference(tx: DbTx, scope: Scope, id: string) {
  await requireInventoryAccess(tx, scope);
  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const article = await tx.inventoryArticle.findFirst({
    where: { ...where, id },
    select: { unit: true, baseUnitCode: true, taxClassId: true, lifecycle: true },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  return {
    unit: effectiveBaseUnit(article),
    taxClassId: article.taxClassId,
    taxBasisPoints: await readArticlePricePreviewTaxRate(tx, scope, article.taxClassId),
    lifecycle: article.lifecycle,
  };
}

/** Internal projection for callers that already authorized an article reference. */
export async function readArticlePricePreviewTaxRate(tx: DbTx, scope: Scope, taxClassId: string | null) {
  if (!taxClassId) return null;
  const taxClass = await tx.erpTaxClass.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id: taxClassId, active: true },
    select: { pricePreviewTaxBasisPoints: true },
  });
  return taxClass?.pricePreviewTaxBasisPoints ?? null;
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
  return readPricingVariantGroups(tx, s, groupIds);
}

function readPricingVariantGroups(tx: DbTx, s: Scope, groupIds: readonly string[]) {
  if (!groupIds.length) return [];
  return tx.inventoryVariantGroup.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: { in: [...groupIds] },
    },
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
  return membership
    ? tx.inventoryVariantGroup.findFirst({
        where: { ...scope, id: membership.groupId },
        select: variantGroupSelect,
      })
    : null;
}

/** Bounded Inventory-owned member IDs for reviewing a Sales template change. */
export async function salesPricingVariantMemberIds(
  tx: DbTx,
  s: Scope,
  groupId: string,
  maximum: number,
) {
  await requireInventoryAccess(tx, s);
  const rows = await tx.inventoryVariant.findMany({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, groupId },
    select: { articleId: true },
    orderBy: { articleId: "asc" },
    take: maximum + 1,
  });
  if (rows.length > maximum)
    throw new DomainError("PRICE_CHANGE_VARIANT_GROUP_LIMIT", 422);
  return rows.map(({ articleId }) => articleId);
}

export type PricingVariantGroup = Awaited<
  ReturnType<typeof salesPricingVariantGroups>
>[number];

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
  if (!references.length) return [];
  if (authorizedOrderIntake(tx, s)) await requireModule(tx, s);
  else await requireInventoryAccess(tx, s);
  return readPricingArticles(tx, s, references);
}

/** Machine delivery accepts only scoped concrete article IDs, never stock positions. */
export async function commercePricingArticles(
  tx: DbTx,
  principal: ApiPrincipal,
  articleIds: readonly string[],
) {
  requireApiScope(principal, COMMERCE_PRICING_READ);
  await requireModule(tx, principal.scope);
  return readPricingArticles(tx, principal.scope, articleIds.map((articleId) => ({ articleId })));
}

async function readPricingArticles(
  tx: DbTx,
  s: Scope,
  references: readonly { articleId?: string; itemId?: string }[],
): Promise<(PricingArticle | null)[]> {
  if (references.length === 0) return [];
  if (references.length > 50)
    throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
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
  const groups = await readPricingVariantGroups(tx, s, [
    ...new Set(variants.map(({ groupId }) => groupId)),
  ]);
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
