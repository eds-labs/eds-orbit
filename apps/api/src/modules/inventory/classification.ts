import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { INVENTORY_ARTICLE_TAG_DOMAIN } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import type {
  ArticleTagCreate,
  ArticleTagPatch,
  ArticleTagQuery,
  ArticleTagRow,
  ItemGroupCreate,
  ItemGroupPatch,
  ItemGroupQuery,
  ItemGroupRow,
} from "./classification-schemas.ts";
import { listDirectoryPage } from "./directory.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const tagScopeWhere = (scope: Scope) => ({
  ...scopeWhere(scope),
  domain: INVENTORY_ARTICLE_TAG_DOMAIN,
});

const commonSorts = {
  name: Prisma.sql`lower("name")`,
  description: Prisma.sql`lower("description")`,
  active: Prisma.sql`"active"`,
  articleCount: Prisma.sql`"articleCount"`,
  updatedAt: Prisma.sql`"updatedAt"`,
};
const itemGroupSorts = {
  ...commonSorts,
  groupNumber: Prisma.sql`"groupNumber"`,
  sortOrder: Prisma.sql`"sortOrder"`,
} satisfies Record<ItemGroupQuery["sort"], Prisma.Sql>;
const articleTagSorts = {
  ...commonSorts,
  color: Prisma.sql`"color"`,
} satisfies Record<ArticleTagQuery["sort"], Prisma.Sql>;

type DirectoryFilter = Pick<ItemGroupQuery, "q" | "status">;
const all = { q: "", status: "all" } satisfies DirectoryFilter;

function itemGroupRows(
  { workspaceId, projectId }: Scope,
  { q, status }: DirectoryFilter,
  id?: string,
) {
  return Prisma.sql`
    SELECT item_group.id, item_group."groupNumber", item_group.name,
      item_group.description, item_group.active, item_group."sortOrder",
      item_group.version, item_group."createdAt", item_group."updatedAt",
      (SELECT count(*)::int FROM "InventoryArticle" AS article
        WHERE article."workspaceId" = item_group."workspaceId"
          AND article."projectId" = item_group."projectId"
          AND article."itemGroupId" = item_group.id) AS "articleCount"
    FROM "InventoryItemGroup" AS item_group
    WHERE item_group."workspaceId" = ${workspaceId}::uuid
      AND item_group."projectId" = ${projectId}::uuid
      ${id ? Prisma.sql`AND item_group.id = ${id}::uuid` : Prisma.empty}
      ${status === "all" ? Prisma.empty : Prisma.sql`AND item_group.active = ${status === "active"}`}
      ${
        q
          ? Prisma.sql`AND (
            strpos(lower(item_group."groupNumber"), lower(${q})) > 0
            OR strpos(lower(item_group.name), lower(${q})) > 0
            OR strpos(lower(item_group.description), lower(${q})) > 0
          )`
          : Prisma.empty
      }
  `;
}

function articleTagDirectoryRows(
  { workspaceId, projectId }: Scope,
  { q, status }: DirectoryFilter,
  id?: string,
) {
  return Prisma.sql`
    SELECT tag.id, tag.name, tag.color, tag.description, tag.active, tag.domain,
      tag.version, tag."createdAt", tag."updatedAt",
      (SELECT count(*)::int FROM "InventoryArticleTag" AS link
        WHERE link."workspaceId" = tag."workspaceId"
          AND link."projectId" = tag."projectId"
          AND link.domain = tag.domain AND link."tagId" = tag.id) AS "articleCount"
    FROM "ErpTag" AS tag
    WHERE tag."workspaceId" = ${workspaceId}::uuid
      AND tag."projectId" = ${projectId}::uuid
      AND tag.domain = ${INVENTORY_ARTICLE_TAG_DOMAIN}
      ${id ? Prisma.sql`AND tag.id = ${id}::uuid` : Prisma.empty}
      ${status === "all" ? Prisma.empty : Prisma.sql`AND tag.active = ${status === "active"}`}
      ${q ? Prisma.sql`AND strpos(lower(tag.name), lower(${q})) > 0` : Prisma.empty}
  `;
}

export const listItemGroups = (tx: DbTx, scope: Scope, query: ItemGroupQuery) =>
  listDirectoryPage<ItemGroupRow>(
    tx,
    itemGroupRows(scope, query),
    itemGroupSorts[query.sort],
    query,
  );

export const listArticleTags = (
  tx: DbTx,
  scope: Scope,
  query: ArticleTagQuery,
) =>
  listDirectoryPage<ArticleTagRow>(
    tx,
    articleTagDirectoryRows(scope, query),
    articleTagSorts[query.sort],
    query,
  );

export async function itemGroupDetails(tx: DbTx, scope: Scope, id: string) {
  const [row] = await tx.$queryRaw<ItemGroupRow[]>(
    itemGroupRows(scope, all, id),
  );
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function articleTagDetails(tx: DbTx, scope: Scope, id: string) {
  const [row] = await tx.$queryRaw<ArticleTagRow[]>(
    articleTagDirectoryRows(scope, all, id),
  );
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

async function requireFreeGroupNumber(
  tx: DbTx,
  scope: Scope,
  groupNumber: string | undefined,
  except?: string,
) {
  if (groupNumber === undefined) return;
  const existing = await tx.inventoryItemGroup.findFirst({
    where: {
      ...scopeWhere(scope),
      groupNumber,
      id: except ? { not: except } : undefined,
    },
    select: { id: true },
  });
  if (existing)
    throw new DomainError("INVENTORY_ITEM_GROUP_NUMBER_CONFLICT", 409);
}

async function requireFreeTagName(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  name: string | undefined,
  except?: string,
) {
  if (name === undefined) return;
  const [existing] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ErpTag"
    WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
      AND domain = ${INVENTORY_ARTICLE_TAG_DOMAIN}
      AND lower(name) = lower(${name})
      ${except ? Prisma.sql`AND id <> ${except}::uuid` : Prisma.empty}
  `;
  if (existing) throw new DomainError("ERP_TAG_NAME_CONFLICT", 409);
}

export async function addItemGroup(
  tx: DbTx,
  scope: Scope,
  input: ItemGroupCreate,
) {
  await requireFreeGroupNumber(tx, scope, input.groupNumber);
  const { id } = await tx.inventoryItemGroup.create({
    data: { ...ids(scope), ...input },
    select: { id: true },
  });
  await audit(tx, scope, "inventory.item_group.created", id);
  return itemGroupDetails(tx, scope, id);
}

export async function addArticleTag(
  tx: DbTx,
  scope: Scope,
  input: ArticleTagCreate,
) {
  await requireFreeTagName(tx, scope, input.name);
  const { id } = await tx.erpTag.create({
    data: { ...ids(scope), ...input, domain: INVENTORY_ARTICLE_TAG_DOMAIN },
    select: { id: true },
  });
  await audit(tx, scope, "inventory.article_tag.created", id);
  return articleTagDetails(tx, scope, id);
}

export async function updateItemGroup(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, ...changes }: ItemGroupPatch,
) {
  const where = { ...scopeWhere(scope), id };
  const existing = await tx.inventoryItemGroup.findFirst({
    where,
    select: { version: true },
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  if (existing.version !== version)
    throw new DomainError("INVENTORY_ITEM_GROUP_VERSION_CONFLICT", 409);
  await requireFreeGroupNumber(tx, scope, changes.groupNumber, id);
  const { count } = await tx.inventoryItemGroup.updateMany({
    where: { ...where, version },
    data: changes,
  });
  if (!count)
    throw new DomainError("INVENTORY_ITEM_GROUP_VERSION_CONFLICT", 409);
  await audit(tx, scope, "inventory.item_group.updated", id, {
    fields: Object.keys(changes),
  });
  return itemGroupDetails(tx, scope, id);
}

export async function updateArticleTag(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, ...changes }: ArticleTagPatch,
) {
  const where = { ...tagScopeWhere(scope), id };
  const existing = await tx.erpTag.findFirst({
    where,
    select: { version: true },
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  if (existing.version !== version)
    throw new DomainError("ERP_TAG_VERSION_CONFLICT", 409);
  await requireFreeTagName(tx, scope, changes.name, id);
  const { count } = await tx.erpTag.updateMany({
    where: { ...where, version },
    data: changes,
  });
  if (!count) throw new DomainError("ERP_TAG_VERSION_CONFLICT", 409);
  await audit(tx, scope, "inventory.article_tag.updated", id, {
    fields: Object.keys(changes),
  });
  return articleTagDetails(tx, scope, id);
}
