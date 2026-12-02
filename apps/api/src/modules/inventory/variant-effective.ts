import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

type TextScope = Pick<Scope, "workspaceId" | "projectId">;
type Category = { articleId: string; categoryId: string; isPrimary: boolean };
type Classification = {
  categoryIds: string[];
  primaryCategoryId: string | null;
};
export type EffectiveVariantMaster = {
  groupId: string | null;
  manufacturerId: string | null;
  brandId: string | null;
  itemGroupId: string | null;
  originCountry: string | null;
  customsCode: string | null;
  customsSystem: string | null;
};

const tenant = ({ workspaceId, projectId }: TextScope) =>
  Prisma.sql`"workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid`;

function categoryClassification(rows: Category[]): Classification {
  return {
    categoryIds: rows.map(({ categoryId }) => categoryId),
    primaryCategoryId:
      rows.find(({ isPrimary }) => isPrimary)?.categoryId ?? null,
  };
}

export async function effectiveCategoriesForArticles(
  tx: DbTx,
  scope: TextScope,
  articleIds: readonly string[],
) {
  const values = new Map(articleIds.map((id) => [id, [] as Category[]]));
  if (!articleIds.length) return new Map<string, Classification>();
  const rows = await tx.$queryRaw<Category[]>`
    SELECT "articleId","categoryId","isPrimary" FROM "InventoryEffectiveArticleCategory"
    WHERE ${tenant(scope)} AND "articleId" IN (${Prisma.join(articleIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY "categoryId"
  `;
  for (const row of rows) values.get(row.articleId)!.push(row);
  return new Map(
    [...values].map(([id, entries]) => [id, categoryClassification(entries)]),
  );
}

export async function articleEffectiveCategories(
  tx: DbTx,
  scope: TextScope,
  articleId: string,
) {
  return (await effectiveCategoriesForArticles(tx, scope, [articleId])).get(
    articleId,
  )!;
}

export async function groupEffectiveCategories(
  tx: DbTx,
  scope: TextScope,
  groupId: string,
) {
  const rows = await tx.inventoryVariant.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      groupId,
    },
    select: { articleId: true },
  });
  return effectiveCategoriesForArticles(
    tx,
    scope,
    rows.map(({ articleId }) => articleId),
  );
}

export async function effectiveVariantMaster(
  tx: DbTx,
  scope: TextScope,
  { id }: { id: string },
) {
  const [effective] = await tx.$queryRaw<EffectiveVariantMaster[]>`
    SELECT "groupId","manufacturerId","brandId","itemGroupId","originCountry","customsCode","customsSystem"
    FROM "InventoryEffectiveArticleMaster" WHERE ${tenant(scope)} AND "articleId" = ${id}::uuid
  `;
  if (!effective) throw new DomainError("NOT_FOUND", 404);
  return effective;
}
