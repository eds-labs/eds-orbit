import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export const variantScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export async function lockedArticleVariantAxes(
  tx: DbTx,
  scope: Scope,
  articleId: string,
): Promise<Set<string>> {
  const where = variantScope(scope);
  const variant = await tx.inventoryVariant.findFirst({
    where: { ...where, articleId },
    select: { groupId: true },
  });
  const group =
    variant &&
    (await tx.inventoryVariantGroup.findFirst({
      where: { ...where, id: variant.groupId },
      select: { axisIds: true },
    }));
  return new Set(group?.axisIds);
}
