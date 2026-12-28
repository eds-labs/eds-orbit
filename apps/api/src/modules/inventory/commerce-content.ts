import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { articleEffectiveCategories, effectiveVariantMaster } from "./variant-effective.ts";
import { effectiveArticleAttributes } from "./article-attributes.ts";
import { readArticleContent } from "./localized-content.ts";
import { requireModule } from "./gate.ts";
import { requireInventoryAccess } from "./service.ts";
import { listMedia } from "./media.ts";
import { effectiveMediaAssignmentIds, resolveVariantMedia } from "./variant-media.ts";
import { DomainError } from "../../shared.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

export async function commerceNativeContent(tx: DbTx, scope: Scope, articleId: string, reader: "member" | "authorized-connector") {
  if (reader === "member") await requireInventoryAccess(tx, scope);
  else await requireModule(tx, scope);
  const where = { ...tenant(scope), id: articleId };
  const article = await tx.inventoryArticle.findFirst({
    where, select: { id: true, name: true, canonicalNameLanguage: true },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const [text, categories, master, gallery] = await Promise.all([
    readArticleContent(tx, scope, article),
    articleEffectiveCategories(tx, scope, articleId),
    effectiveVariantMaster(tx, scope, article),
    resolveVariantMedia(tx, scope, articleId),
  ]);
  const [brand, manufacturer, attributes, releases] = await Promise.all([
    master.brandId && tx.inventoryBrand.findFirst({ where: { ...tenant(scope), id: master.brandId, active: true }, select: { name: true } }),
    master.manufacturerId && tx.inventoryManufacturer.findFirst({ where: { ...tenant(scope), id: master.manufacturerId, active: true }, select: { displayName: true } }),
    effectiveArticleAttributes(tx, scope, articleId, categories.categoryIds, categories.primaryCategoryId),
    tx.inventoryMediaRelease.findMany({
      where: { ...tenant(scope), assignmentId: { in: gallery.items.map(({ media }) => media.id) }, scope: "public", revokedAt: null },
      select: { id: true, assignmentId: true, versionId: true },
    }),
  ]);
  return { article, text, categories, groupId: master.groupId, attributes: attributes.items, brand: brand ? brand.name : null,
    manufacturer: manufacturer ? manufacturer.displayName : null, gallery, releases };
}

export async function commerceNativeTaxonomy(
  tx: DbTx, scope: Scope, kind: "category" | "attribute",
  query: { ids?: string[]; search?: string; after?: string; limit?: number },
) {
  await requireInventoryAccess(tx, scope);
  const { ids, search, after, limit = 100 } = query;
  const where = {
    ...tenant(scope), active: true,
    id: { ...(ids && { in: ids }), ...(after && { gt: after }) },
    ...(search && { name: { contains: search, mode: "insensitive" as const } }),
  };
  if (kind === "category") {
    return (await tx.inventoryCategory.findMany({ where, select: { id: true, name: true }, orderBy: { id: "asc" }, take: limit }))
      .map((row) => ({ ...row, kind: null, unitCode: null, options: [] as { id: string; name: string }[] }));
  }
  const definitions = await tx.inventoryAttributeDefinition.findMany({
    where, select: { id: true, name: true, kind: true, unitCode: true },
    orderBy: { id: "asc" }, take: limit,
  });
  const options = await tx.inventoryAttributeOption.findMany({
    where: { ...tenant(scope), active: true, definitionId: { in: definitions.map(({ id }) => id) } },
    select: { id: true, name: true, definitionId: true }, orderBy: { name: "asc" },
  });
  const byDefinition = new Map<string, { id: string; name: string }[]>();
  for (const { definitionId, ...option } of options) {
    const group = byDefinition.get(definitionId) ?? [];
    group.push(option);
    byDefinition.set(definitionId, group);
  }
  return definitions.map((row) => ({ ...row, options: byDefinition.get(row.id) ?? [] }));
}

export async function commerceMediaEligibility(tx: DbTx, scope: Scope, articleId: string) {
  await requireModule(tx, scope);
  return effectiveMediaAssignmentIds(tx, scope, articleId);
}

export async function commerceVariantGroupMedia(tx: DbTx, scope: Scope, groupId: string) {
  await requireInventoryAccess(tx, scope);
  return listMedia(tx, scope, { kind: "variant-groups", id: groupId });
}
