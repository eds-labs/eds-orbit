import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { articleOperations } from "./article-policy.ts";
import { requireModule } from "./gate.ts";
import { evaluateRestrictions } from "./regulatory-rules.ts";
import { requireInventoryAccess } from "./service.ts";

type CatalogReader = "member" | "authorized-connector";

/** Minimal native projection for an already authorized Commerce operation. */
export async function commerceCatalogReferences(
  tx: DbTx, scope: Scope, articleIds: readonly string[], groupIds: readonly string[], reader: CatalogReader,
) {
  if (reader === "member") await requireInventoryAccess(tx, scope);
  else await requireModule(tx, scope);
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const memberships = await tx.inventoryVariant.findMany({
    where: { ...tenant, OR: [{ articleId: { in: [...articleIds] } }, { groupId: { in: [...groupIds] } }] },
    select: { articleId: true, groupId: true },
  });
  const selectedGroups = [...new Set([...groupIds, ...memberships.map(({ groupId }) => groupId)])];
  const selectedArticles = [...new Set([...articleIds, ...memberships.map(({ articleId }) => articleId)])];
  const [articles, groups, restrictions] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...tenant, id: { in: selectedArticles } },
      select: {
        id: true, sku: true, name: true, baseUnitCode: true, articleType: true,
        lifecycle: true, salesEnabled: true, stockMode: true, purchasingEnabled: true, version: true,
      },
    }),
    tx.inventoryVariantGroup.findMany({
      where: { ...tenant, id: { in: selectedGroups } },
      select: { id: true, name: true, active: true, version: true },
    }),
    evaluateRestrictions(tx, scope, selectedArticles, "order", null, new Date()),
  ]);
  const groupOf = new Map(memberships.map(({ articleId, groupId }) => [articleId, groupId]));
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const blocked = new Set(restrictions.issues.map(({ articleId }) => articleId));
  return {
    groups,
    articles: articles.map((article) => {
      const groupId = groupOf.get(article.id) ?? null;
      const group = groupId ? groupById.get(groupId) : undefined;
      return {
        id: article.id, sku: article.sku, name: article.name, baseUnitCode: article.baseUnitCode,
        articleType: article.articleType, lifecycle: article.lifecycle, sourceRevision: article.version,
        variantGroupId: groupId, groupRevision: group?.version ?? null,
        saleAllowed: !articleOperations(article).sale && !blocked.has(article.id) && (!groupId || group?.active === true),
      };
    }),
  };
}
