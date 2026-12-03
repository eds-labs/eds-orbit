import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { inventoryLookupKey } from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { articleOperations } from "./article-policy.ts";
import { requireInventoryAccess } from "./service.ts";

/** Resolve only the requested article identities under the caller's Inventory read rights. */
export async function purchasingImportArticles(
  tx: DbTx,
  scope: Scope,
  input: { articleIds: readonly string[]; gtins: readonly string[] },
) {
  await requireInventoryAccess(tx, scope);
  const { workspaceId, projectId } = scope;
  const keys = [...new Set(input.gtins.map(inventoryLookupKey))];
  const gtinMatches = keys.length
    ? await tx.$queryRaw<{ articleId: string; key: string }[]>`
    SELECT id AS "articleId", inventory_lookup_key(ean) AS key
      FROM "InventoryArticle"
      WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
        AND ean IS NOT NULL AND inventory_lookup_key(ean) IN (${Prisma.join(keys)})
    UNION
    SELECT "articleId", inventory_lookup_key(value) AS key
      FROM "InventoryArticleIdentifier"
      WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
        AND kind IN ('gtin', 'ean', 'upc') AND inventory_lookup_key(value) IN (${Prisma.join(keys)})
  `
    : [];
  const articles = await tx.inventoryArticle.findMany({
    where: {
      workspaceId,
      projectId,
      id: {
        in: [
          ...new Set([
            ...input.articleIds,
            ...gtinMatches.map((row) => row.articleId),
          ]),
        ],
      },
    },
    select: {
      id: true,
      sku: true,
      name: true,
      baseUnitCode: true,
      articleType: true,
      lifecycle: true,
      salesEnabled: true,
      purchasingEnabled: true,
      stockMode: true,
    },
  });
  return {
    gtinMatches,
    articles: articles.map((row) => ({
      article: {
        id: row.id,
        sku: row.sku,
        name: row.name,
        baseUnitCode: row.baseUnitCode,
      },
      purchasable: articleOperations(row).purchase === null,
    })),
  };
}
