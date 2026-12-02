import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

type CategoryAssignmentInput = {
  categoryIds?: string[];
  primaryCategoryId?: string | null;
};

const assignmentScope = (
  { workspaceId, projectId }: Scope,
  articleId: string,
) => ({ workspaceId, projectId, articleId });

/** Validate against the same category tree snapshot as the scoped article write. */
export async function planCategoryAssignments(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  articleId: string,
  { categoryIds, primaryCategoryId }: CategoryAssignmentInput,
) {
  if (categoryIds === undefined && primaryCategoryId === undefined) return null;
  const existing = await tx.inventoryArticleCategory.findMany({
    where: { workspaceId, projectId, articleId },
    select: { categoryId: true, isPrimary: true },
  });
  const previous = new Set(existing.map((link) => link.categoryId));
  const next = new Set(categoryIds ?? previous);
  const previousPrimaryId =
    existing.find((link) => link.isPrimary)?.categoryId ?? null;
  const nextPrimaryId =
    primaryCategoryId === undefined
      ? previousPrimaryId && next.has(previousPrimaryId)
        ? previousPrimaryId
        : null
      : primaryCategoryId;
  if (nextPrimaryId && !next.has(nextPrimaryId))
    throw new DomainError("ARTICLE_PRIMARY_CATEGORY_INVALID", 400);

  const added = [...next].filter((id) => !previous.has(id));
  const removed = [...previous].filter((id) => !next.has(id));
  const checked = new Set(added);
  if (nextPrimaryId && nextPrimaryId !== previousPrimaryId)
    checked.add(nextPrimaryId);
  // A retained assignment, including an archived primary, remains valid.
  if (checked.size) {
    const wanted = Prisma.join(
      [...checked].map((id) => Prisma.sql`${id}::uuid`),
    );
    const categories = await tx.$queryRaw<
      { effectiveActive: boolean }[]
    >(Prisma.sql`
      SELECT public.inventory_category_effective_active("workspaceId", "projectId", "id") AS "effectiveActive"
      FROM "InventoryCategory"
      WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
        AND "id" IN (${wanted})
    `);
    if (categories.length !== checked.size)
      throw new DomainError("ARTICLE_CATEGORY_INVALID", 404);
    if (categories.some(({ effectiveActive }) => !effectiveActive))
      throw new DomainError("ARTICLE_CATEGORY_INACTIVE", 409);
  }
  return {
    added,
    removed,
    previousPrimaryId,
    primaryCategoryId: nextPrimaryId,
  };
}

type CategoryAssignmentPlan = NonNullable<
  Awaited<ReturnType<typeof planCategoryAssignments>>
>;

export async function applyCategoryAssignments(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  {
    added,
    removed,
    previousPrimaryId,
    primaryCategoryId,
  }: CategoryAssignmentPlan,
) {
  const where = assignmentScope(scope, articleId);
  if (removed.length) {
    await tx.inventoryArticleCategory.deleteMany({
      where: { ...where, categoryId: { in: removed } },
    });
  }
  if (added.length) {
    await tx.inventoryArticleCategory.createMany({
      data: added.map((categoryId) => ({ ...where, categoryId })),
    });
  }
  if (primaryCategoryId === previousPrimaryId) return;
  if (previousPrimaryId && !removed.includes(previousPrimaryId)) {
    await tx.inventoryArticleCategory.updateMany({
      where: { ...where, categoryId: previousPrimaryId, isPrimary: true },
      data: { isPrimary: false },
    });
  }
  if (primaryCategoryId) {
    const { count } = await tx.inventoryArticleCategory.updateMany({
      where: { ...where, categoryId: primaryCategoryId },
      data: { isPrimary: true },
    });
    if (!count) throw new DomainError("ARTICLE_PRIMARY_CATEGORY_INVALID", 400);
  }
}
