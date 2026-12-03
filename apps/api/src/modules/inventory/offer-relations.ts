import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { OfferRelationSuggestions } from "../../../../../packages/schemas/src/inventory-relations.ts";
import { DomainError } from "../../shared.ts";
import { availableSetLocations } from "./bundles.ts";
import {
  relationLanguages,
  relationNameSql,
  relationScope,
  relationSearch,
} from "./relation-projection.ts";
import { requireInventoryAccess } from "./service.ts";
import { effectiveBaseUnit } from "./units.ts";

/** A bounded Sales projection. Internal notes, file IDs and physical balances stay in Inventory. */
export async function offerRelationSuggestions(
  tx: DbTx,
  scope: Scope,
  reference: { itemId: string } | { articleId: string },
  locale?: string,
  {
    page = 1,
    pageSize = 15,
    q = "",
  }: { page?: number; pageSize?: number; q?: string } = {},
): Promise<OfferRelationSuggestions> {
  await requireInventoryAccess(tx, scope);
  const where = relationScope(scope);
  const articleId =
    "itemId" in reference
      ? (
          await tx.financeStockItem.findFirst({
            where: { ...where, id: reference.itemId },
            select: { articleId: true },
          })
        )?.articleId
      : reference.articleId;
  if (
    !articleId ||
    !(await tx.inventoryArticle.findFirst({
      where: { ...where, id: articleId },
      select: { id: true },
    }))
  )
    throw new DomainError("NOT_FOUND", 404);
  const languages = await relationLanguages(tx, scope, locale);
  type Candidate = Omit<
    OfferRelationSuggestions["items"][number],
    "options"
  > & { articleType: string; stockMode: string };
  const [results] = await tx.$queryRaw<{ items: Candidate[]; total: number }[]>`
    WITH reasons AS (
      SELECT r."targetId", jsonb_agg(jsonb_build_object('kind',r.kind,'origin',r.origin) ORDER BY r.kind) AS reasons
      FROM "InventoryEffectiveArticleRelation" r
      WHERE (r."workspaceId",r."projectId",r."sourceId") = (${scope.workspaceId}::uuid,${scope.projectId}::uuid,${articleId}::uuid)
        AND r.kind IN ('accessory','spare_part','alternative','cross_sell','up_sell')
      GROUP BY r."targetId"
    ), matching AS (
      SELECT article.id AS "articleId",article.sku,localized.name,article.unit,article."baseUnitCode",article."articleType",article."stockMode",r.reasons
      FROM reasons r
      JOIN "InventoryArticle" article ON (article."workspaceId",article."projectId",article.id) = (${scope.workspaceId}::uuid,${scope.projectId}::uuid,r."targetId")
      ${relationNameSql(languages)}
      WHERE article.lifecycle IN ('active','discontinued') AND article."salesEnabled"
        AND (article."stockMode" = 'none' OR article."articleType" IN ('stock','packaging')) ${relationSearch(q)}
    ), page_rows AS (
      SELECT * FROM matching ORDER BY lower(name), sku, "articleId" LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(page_rows) ORDER BY lower(name), sku, "articleId") FROM page_rows), '[]'::jsonb) AS items,
      (SELECT count(*)::int FROM matching) AS total
  `;
  const { items, total } = results!;
  const [positions, bundleLocations] = await Promise.all([
    tx.financeStockItem.findMany({
      where: {
        ...where,
        articleId: {
          in: items
            .filter((item) => item.stockMode === "tracked")
            .map((item) => item.articleId),
        },
      },
      orderBy: [{ location: "asc" }, { id: "asc" }],
      select: { articleId: true, location: true, id: true },
    }),
    availableSetLocations(
      tx,
      scope,
      items
        .filter((item) => item.articleType === "bundle")
        .map((item) => item.articleId),
    ),
  ]);
  const stockOptions = new Map<
    string,
    OfferRelationSuggestions["items"][number]["options"]
  >();
  for (const { articleId, id, location } of positions) {
    const listed = stockOptions.get(articleId) ?? [];
    listed.push({ articleId, itemId: id, location });
    stockOptions.set(articleId, listed);
  }
  return {
    total,
    page,
    pageSize,
    items: items.map(({ articleType, stockMode, ...item }) => {
      const { articleId } = item;
      const withLocation = (location: string | null) => ({
        articleId,
        itemId: null,
        location,
      });
      const options =
        articleType === "bundle"
          ? (bundleLocations.get(articleId) ?? []).map(withLocation)
          : stockMode === "tracked"
            ? (stockOptions.get(articleId) ?? [])
            : [withLocation(null)];
      return { ...item, baseUnitCode: effectiveBaseUnit(item), options };
    }),
  };
}
