import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { copyCategoryImages } from "./media.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  copyCategoryContent,
  planLocalizedContent,
  readCategoryContent,
  writeCategoryContent,
} from "./localized-content.ts";
import type {
  categoryImpactView,
  createCategoryInput,
  duplicateCategoryInput,
  patchCategoryInput,
} from "./article-schemas.ts";

const categoryFields = {
  id: true,
  name: true,
  canonicalNameLanguage: true,
  parentId: true,
  sortOrder: true,
  categoryNumber: true,
  active: true,
  version: true,
} as const;

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

async function categoryFor(tx: DbTx, scope: Scope, id: string) {
  const category = await tx.inventoryCategory.findFirst({
    where: { ...scopeWhere(scope), id },
    select: categoryFields,
  });
  if (!category) throw new DomainError("NOT_FOUND", 404);
  return category;
}

async function withEffectiveStatus<T extends { id: string }>(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  category: T,
) {
  const [status] = await tx.$queryRaw<{ effectiveActive: boolean }[]>`
    SELECT public.inventory_category_effective_active(
      ${workspaceId}::uuid, ${projectId}::uuid, ${category.id}::uuid
    ) AS "effectiveActive"
  `;
  return { ...category, effectiveActive: status!.effectiveActive };
}

export async function categoryContentDetails(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  const { canonicalNameLanguage, ...category } = await categoryFor(
    tx,
    scope,
    id,
  );
  return {
    ...(await withEffectiveStatus(tx, scope, category)),
    ...(await readCategoryContent(tx, scope, { id, canonicalNameLanguage })),
  };
}

async function validateParent(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  parentId: string | null | undefined,
  subject?: string,
) {
  if (!parentId) return;
  if (parentId === subject) throw new DomainError("CATEGORY_CYCLE", 409);
  const parents = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE ancestors AS (
      SELECT "id", "parentId" FROM "InventoryCategory"
      WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
        AND "id" = ${parentId}::uuid
      UNION
      SELECT parent."id", parent."parentId" FROM "InventoryCategory" AS parent
      JOIN ancestors ON parent."id" = ancestors."parentId"
      WHERE parent."workspaceId" = ${workspaceId}::uuid AND parent."projectId" = ${projectId}::uuid
    )
    SELECT "id" FROM ancestors
  `;
  if (!parents.length) throw new DomainError("NOT_FOUND", 404);
  if (parents.some(({ id }) => id === subject))
    throw new DomainError("CATEGORY_CYCLE", 409);
}

async function validateCategoryNumber(
  tx: DbTx,
  scope: Scope,
  categoryNumber: string | undefined,
) {
  if (categoryNumber === undefined) return;
  if (
    await tx.inventoryCategory.findFirst({
      where: { ...scopeWhere(scope), categoryNumber },
      select: { id: true },
    })
  ) {
    throw new DomainError("CATEGORY_NUMBER_CONFLICT", 409);
  }
}

export async function createCategory(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof createCategoryInput>,
) {
  const { content, ...fields } = input;
  await validateParent(tx, scope, input.parentId);
  await validateCategoryNumber(tx, scope, input.categoryNumber);
  const localized = content
    ? await planLocalizedContent(
        tx,
        scope,
        "category",
        null,
        fields.name,
        content,
      )
    : null;
  const category = await tx.inventoryCategory.create({
    data: { ...ids(scope), ...fields, ...localized?.master },
    select: categoryFields,
  });
  if (localized)
    await writeCategoryContent(tx, scope, category.id, localized.rows);
  await audit(tx, scope, "inventory.category.created", category.id);
  return categoryContentDetails(tx, scope, category.id);
}

export async function patchCategory(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof patchCategoryInput>,
) {
  const { version, content, ...changes } = input;
  const current = await categoryFor(tx, scope, id);
  const expectedVersion = version ?? current.version;
  if (expectedVersion !== current.version)
    throw new DomainError("CATEGORY_VERSION_CONFLICT", 409);
  if (changes.parentId !== current.parentId)
    await validateParent(tx, scope, changes.parentId, current.id);
  if (changes.categoryNumber !== current.categoryNumber)
    await validateCategoryNumber(tx, scope, changes.categoryNumber);
  const localized = content
    ? await planLocalizedContent(
        tx,
        scope,
        "category",
        current,
        changes.name,
        content,
      )
    : null;
  const update = { ...changes, ...localized?.master };
  const { count } = await tx.inventoryCategory.updateMany({
    where: { ...scopeWhere(scope), id: current.id, version: expectedVersion },
    data: { ...update, version: { increment: 1 } },
  });
  if (!count) throw new DomainError("CATEGORY_VERSION_CONFLICT", 409);
  if (localized) await writeCategoryContent(tx, scope, id, localized.rows);
  await audit(tx, scope, "inventory.category.updated", current.id, {
    fields: Object.keys(update),
  });
  return categoryContentDetails(tx, scope, id);
}

export async function duplicateCategory(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof duplicateCategoryInput>,
) {
  const { version, copyContent, copyMedia, ...fields } = input;
  const current = await categoryFor(tx, scope, id);
  if (version !== current.version)
    throw new DomainError("CATEGORY_VERSION_CONFLICT", 409);
  await validateParent(tx, scope, fields.parentId);
  const category = await tx.inventoryCategory.create({
    data: {
      ...ids(scope),
      ...fields,
      canonicalNameLanguage: copyContent ? current.canonicalNameLanguage : null,
    },
    select: categoryFields,
  });
  if (copyContent)
    await copyCategoryContent(tx, scope, current.id, category.id);
  if (copyMedia) await copyCategoryImages(tx, scope, current.id, category.id);
  await audit(tx, scope, "inventory.category.duplicated", category.id, {
    sourceCategoryId: current.id,
    copiedContent: copyContent === true,
    copiedMedia: copyMedia === true,
  });
  return categoryContentDetails(tx, scope, category.id);
}

export async function categoryImpact(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  id: string,
): Promise<z.infer<typeof categoryImpactView>> {
  const [impact] = await tx.$queryRaw<
    (z.infer<typeof categoryImpactView> & { found: boolean })[]
  >`
    WITH RECURSIVE affected AS (
      SELECT "id", "name", "sortOrder" FROM "InventoryCategory"
      WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
        AND "id" = ${id}::uuid
      UNION
      SELECT child."id", child."name", child."sortOrder" FROM "InventoryCategory" AS child
      JOIN affected ON child."parentId" = affected."id"
      WHERE child."workspaceId" = ${workspaceId}::uuid AND child."projectId" = ${projectId}::uuid
    ), affected_links AS (
      SELECT link."articleId", link."isPrimary"
      FROM affected
      JOIN "InventoryEffectiveArticleCategory" AS link ON link."categoryId" = affected."id"
        AND link."workspaceId" = ${workspaceId}::uuid AND link."projectId" = ${projectId}::uuid
    ), article_preview AS (
      SELECT article."id", article."sku", article."name"
      FROM (SELECT DISTINCT "articleId" FROM affected_links) AS links
      JOIN "InventoryArticle" AS article ON article."id" = links."articleId"
        AND article."workspaceId" = ${workspaceId}::uuid AND article."projectId" = ${projectId}::uuid
      ORDER BY article."sku", article."id"
      LIMIT 100
    )
    SELECT EXISTS (SELECT 1 FROM affected) AS "found",
      coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', "id", 'name', "name") ORDER BY "sortOrder", "name", "id")
        FROM affected WHERE "id" <> ${id}::uuid
      ), '[]'::jsonb) AS "descendants",
      coalesce((
        SELECT jsonb_agg(to_jsonb(article_preview) ORDER BY "sku", "id") FROM article_preview
      ), '[]'::jsonb) AS "articles",
      count(DISTINCT "articleId")::int AS "articleCount",
      count(*)::int AS "assignmentCount",
      (count(DISTINCT "articleId") FILTER (WHERE "isPrimary"))::int AS "primaryArticleCount"
    FROM affected_links
  `;
  if (!impact?.found) throw new DomainError("NOT_FOUND", 404);
  const { found: _found, ...result } = impact;
  return result;
}
