import { z } from "zod";
import { type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  createArticleInput,
  createCategoryInput,
  createPositionInput,
  patchArticleInput,
  patchCategoryInput,
} from "./article-schemas.ts";

const scopeFilter = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const identity = {
  id: true,
  sku: true,
  name: true,
  unit: true,
  ean: true,
  version: true,
} as const;
const categoryView = {
  id: true,
  name: true,
  parentId: true,
  sortOrder: true,
} as const;

async function articleFor(tx: DbTx, scope: Scope, id: string) {
  const article = await tx.inventoryArticle.findFirst({
    where: { ...scopeFilter(scope), id },
    select: identity,
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  return article;
}

export async function articleDetails(tx: DbTx, scope: Scope, id: string) {
  const article = await articleFor(tx, scope, id);
  const where = { ...scopeFilter(scope), articleId: id };
  const positions = await tx.financeStockItem.findMany({
    where,
    select: { id: true, location: true, onHand: true, reserved: true },
    orderBy: [{ location: "asc" }, { id: "asc" }],
  });
  const assignments = await tx.inventoryArticleCategory.findMany({
    where,
    select: { categoryId: true },
    orderBy: { categoryId: "asc" },
  });
  return {
    ...article,
    categoryIds: assignments.map(({ categoryId }) => categoryId),
    positions: positions.map((position) => ({
      ...position,
      available: position.onHand - position.reserved,
    })),
  };
}

async function addPosition(
  tx: DbTx,
  scope: Scope,
  article: Awaited<ReturnType<typeof articleFor>>,
  location: string,
) {
  const { id: articleId, sku, unit, name: variant } = article;
  const previous = await tx.financeStockItem.findFirst({
    where: { ...scopeFilter(scope), sku, location },
    select: { articleId: true },
  });
  if (previous?.articleId === articleId) return;
  if (previous) throw new DomainError("STOCK_POSITION_CONFLICT", 409);
  const position = await tx.financeStockItem.create({
    data: { ...ids(scope), articleId, sku, unit, variant, location },
    select: { id: true },
  });
  await audit(tx, scope, "inventory.position.created", position.id, {
    articleId,
  });
}

export async function createArticle(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof createArticleInput>,
) {
  const { location, ...fields } = input;
  const article = await tx.inventoryArticle.create({
    data: { ...ids(scope), ...fields },
    select: identity,
  });
  if (location !== undefined) await addPosition(tx, scope, article, location);
  await audit(tx, scope, "inventory.article.created", article.id);
  return articleDetails(tx, scope, article.id);
}

export async function createPosition(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof createPositionInput>,
) {
  const article = await articleFor(tx, scope, id);
  await addPosition(tx, scope, article, input.location);
  return articleDetails(tx, scope, id);
}

export async function patchArticle(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof patchArticleInput>,
) {
  const { version, categoryIds, ...changes } = input;
  const article = await articleFor(tx, scope, id);
  if (article.version !== version)
    throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  const scoped = scopeFilter(scope);
  if (categoryIds?.length) {
    const count = await tx.inventoryCategory.count({
      where: { ...scoped, id: { in: categoryIds } },
    });
    if (count !== categoryIds.length)
      throw new DomainError("ARTICLE_CATEGORY_INVALID", 404);
  }
  const { count } = await tx.inventoryArticle.updateMany({
    where: { ...scoped, id, version },
    data: { ...changes, version: { increment: 1 } },
  });
  if (!count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  if (changes.name !== undefined) {
    await tx.financeStockItem.updateMany({
      where: { ...scoped, articleId: id },
      data: { variant: changes.name },
    });
  }
  if (categoryIds !== undefined) {
    await tx.inventoryArticleCategory.deleteMany({
      where: {
        ...scoped,
        articleId: id,
        ...(categoryIds.length ? { categoryId: { notIn: categoryIds } } : {}),
      },
    });
    if (categoryIds.length) {
      await tx.inventoryArticleCategory.createMany({
        data: categoryIds.map((categoryId) => ({
          ...scoped,
          articleId: id,
          categoryId,
        })),
        skipDuplicates: true,
      });
    }
  }
  await audit(tx, scope, "inventory.article.updated", id, {
    fields: Object.keys(changes),
    categoryAssignmentsChanged: categoryIds !== undefined,
  });
  return articleDetails(tx, scope, id);
}

async function validateParent(
  tx: DbTx,
  scope: Scope,
  parentId: string | null | undefined,
  subject?: string,
) {
  if (!parentId) return;
  if (parentId === subject?.toLowerCase())
    throw new DomainError("CATEGORY_CYCLE", 409);
  const { projectId } = scope;
  const parents = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE ancestors AS (
      SELECT "id", "parentId" FROM "InventoryCategory"
      WHERE "projectId" = ${projectId}::uuid AND "id" = ${parentId}::uuid
      UNION
      SELECT parent."id", parent."parentId" FROM "InventoryCategory" AS parent
      JOIN ancestors ON parent."id" = ancestors."parentId"
      WHERE parent."projectId" = ${projectId}::uuid
    )
    SELECT "id" FROM ancestors
  `;
  if (!parents.length) throw new DomainError("NOT_FOUND", 404);
  if (parents.some(({ id }) => id === subject?.toLowerCase()))
    throw new DomainError("CATEGORY_CYCLE", 409);
}

export async function createCategory(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof createCategoryInput>,
) {
  await validateParent(tx, scope, input.parentId);
  const category = await tx.inventoryCategory.create({
    data: { ...ids(scope), ...input },
    select: categoryView,
  });
  await audit(tx, scope, "inventory.category.created", category.id);
  return category;
}

export async function patchCategory(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof patchCategoryInput>,
) {
  const where = { ...scopeFilter(scope), id };
  if (
    !(await tx.inventoryCategory.findFirst({ where, select: { id: true } }))
  ) {
    throw new DomainError("NOT_FOUND", 404);
  }
  await validateParent(tx, scope, input.parentId, id);
  const category = await tx.inventoryCategory.update({
    where,
    data: input,
    select: categoryView,
  });
  await audit(tx, scope, "inventory.category.updated", id, {
    fields: Object.keys(input),
  });
  return category;
}
