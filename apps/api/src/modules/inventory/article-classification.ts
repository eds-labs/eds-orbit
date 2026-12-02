import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { INVENTORY_ARTICLE_TAG_DOMAIN } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import type { ArticleTagReference } from "./classification-schemas.ts";

const groupProjection = {
  id: true,
  groupNumber: true,
  name: true,
  active: true,
} as const;

export function articleTagRows(
  { workspaceId, projectId }: Scope,
  articleId: Prisma.Sql,
  effective = false,
) {
  return Prisma.sql`
    FROM ${effective ? Prisma.sql`"InventoryEffectiveArticleTag"` : Prisma.sql`"InventoryArticleTag"`} AS link
    JOIN "ErpTag" AS tag
      ON (tag."workspaceId", tag."projectId", tag."domain", tag.id) =
         (link."workspaceId", link."projectId", link."domain", link."tagId")
    WHERE link."workspaceId" = ${workspaceId}::uuid
      AND link."projectId" = ${projectId}::uuid
      AND link."domain" = ${INVENTORY_ARTICLE_TAG_DOMAIN}
      AND link."articleId" = ${articleId}
  `;
}

export async function readArticleClassification(
  tx: DbTx,
  scope: Scope,
  { id, itemGroupId }: { id: string; itemGroupId: string | null },
) {
  const { workspaceId, projectId } = scope;
  const itemGroup = itemGroupId
    ? await tx.inventoryItemGroup.findFirst({
        where: { workspaceId, projectId, id: itemGroupId },
        select: groupProjection,
      })
    : null;
  const tags = await tx.$queryRaw<ArticleTagReference[]>`
    SELECT tag.id, tag.name, tag.color, tag.active
    ${articleTagRows(scope, Prisma.sql`${id}::uuid`)}
    ORDER BY lower(tag.name), tag.id
  `;
  return { itemGroup, tags };
}

export async function validateNewItemGroup(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  proposed: string | null | undefined,
  previous?: string | null,
) {
  if (!proposed || proposed === previous) return;
  const group = await tx.inventoryItemGroup.findFirst({
    where: { workspaceId, projectId, id: proposed },
    select: { active: true },
  });
  if (!group) throw new DomainError("NOT_FOUND", 404);
  if (!group.active)
    throw new DomainError("INVENTORY_ITEM_GROUP_INACTIVE", 409);
}

type TagChanges = { added: string[]; removed: string[] };

/** The Inventory transaction holds the project lock while it compares and writes the assignment diff. */
export async function planArticleTags(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  articleId: string | null,
  tagIds: string[] | undefined,
): Promise<TagChanges | null> {
  if (tagIds === undefined) return null;
  const where = {
    workspaceId,
    projectId,
    domain: INVENTORY_ARTICLE_TAG_DOMAIN,
  };
  const existing = articleId
    ? await tx.inventoryArticleTag.findMany({
        where: { ...where, articleId },
        select: { tagId: true },
      })
    : [];
  const previous = new Set(existing.map(({ tagId }) => tagId));
  const next = new Set(tagIds);
  const added = tagIds.filter((id) => !previous.has(id));
  const removed = Array.from(previous).filter((id) => !next.has(id));

  if (added.length) {
    const tags = await tx.erpTag.findMany({
      where: { ...where, id: { in: added } },
      select: { active: true },
    });
    if (tags.length !== added.length) throw new DomainError("NOT_FOUND", 404);
    if (tags.some(({ active }) => !active))
      throw new DomainError("INVENTORY_ARTICLE_TAG_INACTIVE", 409);
  }
  return { added, removed };
}

export async function applyArticleTags(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  articleId: string,
  { added, removed }: TagChanges,
) {
  const row = {
    workspaceId,
    projectId,
    articleId,
    domain: INVENTORY_ARTICLE_TAG_DOMAIN,
  };
  if (removed.length)
    await tx.inventoryArticleTag.deleteMany({
      where: { ...row, tagId: { in: removed } },
    });
  if (added.length)
    await tx.inventoryArticleTag.createMany({
      data: added.map((tagId) => ({ ...row, tagId })),
    });
}
