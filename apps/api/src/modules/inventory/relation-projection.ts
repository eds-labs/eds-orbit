import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { eligibleStockSql } from "./stock-balances.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RelationTarget } from "../../../../../packages/schemas/src/inventory-relations.ts";
import { articleOperations } from "./article-policy.ts";
import { articleMediaSummaryJoin } from "./media-list.ts";
import { effectiveBaseUnit } from "./units.ts";
import {
  contentLanguages,
  requireContentLanguage,
} from "./localized-content.ts";

export const relationScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export async function relationLanguages(
  tx: DbTx,
  scope: Scope,
  locale: string | undefined,
) {
  const { defaultLanguage, languages } = await contentLanguages(tx, scope);
  const requested = locale ?? defaultLanguage;
  requireContentLanguage({ defaultLanguage, languages }, requested);
  return { requested, defaultLanguage };
}
type Languages = Awaited<ReturnType<typeof relationLanguages>>;

/** SQL counterpart of the AP01.5c name fallback, needed for sorting before paging. */
export function relationNameSql({ requested, defaultLanguage }: Languages) {
  const tuple = Prisma.sql`article."workspaceId",article."projectId"`;
  return Prisma.sql`
    LEFT JOIN "InventoryVariant" child ON (${tuple},article.id) = (child."workspaceId",child."projectId",child."articleId")
    LEFT JOIN "InventoryArticleContent" edited ON (${tuple},article.id,${requested}) = (edited."workspaceId",edited."projectId",edited."articleId",edited.locale)
    LEFT JOIN "InventoryArticleContent" fallback ON (${tuple},article.id,${defaultLanguage}) = (fallback."workspaceId",fallback."projectId",fallback."articleId",fallback.locale)
    LEFT JOIN "InventoryVariantGroupContent" group_edit ON (${tuple},child."groupId",${requested}) = (group_edit."workspaceId",group_edit."projectId",group_edit."groupId",group_edit.locale)
    LEFT JOIN "InventoryVariantGroupContent" group_default ON (${tuple},child."groupId",${defaultLanguage}) = (group_default."workspaceId",group_default."projectId",group_default."groupId",group_default.locale)
    CROSS JOIN LATERAL (SELECT COALESCE(
      CASE WHEN article."canonicalNameLanguage" = ${requested} THEN article.name ELSE edited.name END,
      group_edit.name,
      CASE WHEN article."canonicalNameLanguage" = ${defaultLanguage} THEN article.name ELSE fallback.name END,
      group_default.name, article.name) AS name) localized
  `;
}

export function relationSearch(q: string) {
  return q
    ? Prisma.sql`AND (strpos(lower(localized.name), lower(${q})) > 0 OR strpos(lower(article.sku), lower(${q})) > 0)`
    : Prisma.empty;
}

export async function relationTargets(
  tx: DbTx,
  scope: Scope,
  ids: string[],
  languages: Languages,
  location?: string,
) {
  if (!ids.length) return new Map<string, RelationTarget>();
  const locationSql = location
    ? Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT CASE WHEN article."articleType" = 'bundle' THEN (
        SELECT min(balance."possibleSets") FROM inventory_set_stock(article."workspaceId",article."projectId",recipe.id,${location}) balance
        WHERE recipe."validUntil" IS NULL OR recipe."validUntil" >= (CURRENT_TIMESTAMP AT TIME ZONE project.timezone)::date
      ) WHEN article."stockMode" = 'tracked' THEN (
        SELECT COALESCE(sum(${eligibleStockSql("p")}),0)::double precision FROM "FinanceStockItem" p
        WHERE (p."workspaceId",p."projectId",p."articleId",p.location) = (article."workspaceId",article."projectId",article.id,${location})
      ) END AS available
      FROM "Project" project
      LEFT JOIN LATERAL (
        SELECT v.id,v."validUntil" FROM "InventorySetVersion" v
        WHERE (v."workspaceId",v."projectId",v."articleId") = (article."workspaceId",article."projectId",article.id)
          AND v."validFrom" <= (CURRENT_TIMESTAMP AT TIME ZONE project.timezone)::date
        ORDER BY v.version DESC LIMIT 1
      ) recipe ON article."articleType" = 'bundle'
      WHERE (project."workspaceId",project.id) = (article."workspaceId",article."projectId")
        AND EXISTS (SELECT FROM "FinanceStockItem" location_row
          WHERE (location_row."workspaceId",location_row."projectId",location_row.location) = (article."workspaceId",article."projectId",${location}))
    ) stock ON true`
    : Prisma.empty;
  const rows = await tx.$queryRaw<
    (Omit<RelationTarget, "saleBlocked"> & {
      salesEnabled: boolean;
      purchasingEnabled: boolean;
      stockMode: string;
    })[]
  >`
    SELECT article.id,article.sku,localized.name,article.lifecycle,article."articleType",article.unit,
      article."baseUnitCode",article."salesEnabled",article."purchasingEnabled",article."stockMode",
      CASE WHEN media_status."mainImage" IS NOT NULL THEN media_status."mainImage" - 'alt' - 'decorative' END AS "mainImage",
      ${location ? Prisma.sql`stock.available` : Prisma.sql`NULL::int`} AS available
    FROM "InventoryArticle" article ${relationNameSql(languages)}
      ${articleMediaSummaryJoin(languages.requested, languages.defaultLanguage)} ${locationSql}
    WHERE (article."workspaceId",article."projectId") = (${scope.workspaceId}::uuid,${scope.projectId}::uuid)
      AND article.id = ANY(${[...new Set(ids)]}::uuid[])
  `;
  return new Map(
    rows.map((row) => {
      const { salesEnabled, purchasingEnabled, stockMode, ...target } = row;
      return [
        row.id,
        {
          ...target,
          baseUnitCode: effectiveBaseUnit(row),
          saleBlocked: articleOperations({
            ...target,
            salesEnabled,
            purchasingEnabled,
            stockMode,
          }).sale,
        },
      ];
    }),
  );
}

export async function searchRelationTargets(
  tx: DbTx,
  scope: Scope,
  query: {
    locale?: string;
    q: string;
    page: number;
    pageSize: number;
    location?: string;
  },
) {
  const { q, page, pageSize, locale, location } = query;
  const languages = await relationLanguages(tx, scope, locale);
  const [result] = await tx.$queryRaw<{ ids: string[]; total: number }[]>`
    WITH matching AS (
      SELECT article.id,localized.name, article.sku
      FROM "InventoryArticle" article ${relationNameSql(languages)}
      WHERE (article."workspaceId",article."projectId") = (${scope.workspaceId}::uuid,${scope.projectId}::uuid) ${relationSearch(q)}
    ), page_rows AS (
      SELECT * FROM matching ORDER BY lower(name), sku, id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT COALESCE((SELECT array_agg(id ORDER BY lower(name), sku, id) FROM page_rows), '{}'::uuid[]) AS ids,
      (SELECT count(*)::int FROM matching) AS total
  `;
  const rows = await relationTargets(
    tx,
    scope,
    result!.ids,
    languages,
    location,
  );
  return {
    items: result!.ids.map((id) => rows.get(id)!),
    total: result!.total,
    page,
    pageSize,
  };
}
