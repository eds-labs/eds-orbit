import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireInventoryAccess } from "./service.ts";
import { eligibleStockSql } from "./stock-balances.ts";

/**
 * Scoped read projections for a Sales list statement. Inventory owns free
 * stock and flags articles needing a separate operation review. The review
 * is conservative: applicability, destination and actual transport are
 * checked by the native reservation/delivery workflow, never by a list.
 */
export async function salesStockIndicators(tx: DbTx, s: Scope) {
  try {
    await requireInventoryAccess(tx, s);
  } catch (error) {
    if (
      error instanceof DomainError &&
      ([403, 404].includes(error.status) ||
        error.code === "MODULE_DEPENDENCY_DISABLED")
    )
      return null;
    throw error;
  }
  const scope = Prisma.sql`"workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid`;
  return {
    positions: Prisma.sql`
      SELECT stock.id, stock."articleId", ${eligibleStockSql("stock")}::bigint AS available
      FROM "FinanceStockItem" stock
      WHERE stock."workspaceId" = ${s.workspaceId}::uuid AND stock."projectId" = ${s.projectId}::uuid`,
    review: Prisma.sql`
      SELECT coverage."articleId"
      FROM "InventoryRecallArticle" coverage JOIN (
        SELECT DISTINCT ON ("recallId") id, hold, "effectiveAt"
        FROM "InventoryRecallRevision" WHERE ${scope}
        ORDER BY "recallId", revision DESC
      ) recall ON recall.id = coverage."revisionId"
      WHERE coverage."workspaceId" = ${s.workspaceId}::uuid AND coverage."projectId" = ${s.projectId}::uuid
        AND recall.hold AND recall."effectiveAt" <= now()
      UNION
      SELECT "articleId" FROM (
        SELECT DISTINCT ON ("articleId", "ruleId") "articleId", deleted, mode, actions, "startAt", "endAt"
        FROM "InventoryCountryRuleRevision" WHERE ${scope}
        ORDER BY "articleId", "ruleId", revision DESC
      ) rules
      WHERE NOT deleted AND mode <> 'unrestricted' AND actions && ARRAY['reserve', 'dispatch']
        AND ("startAt" IS NULL OR "startAt" <= now()) AND ("endAt" IS NULL OR "endAt" > now())
      UNION
      SELECT "articleId" FROM (
        SELECT DISTINCT ON ("articleId") "articleId", data->'transport' AS transport
        FROM "InventoryRegulatoryArticleRevision" WHERE ${scope}
        ORDER BY "articleId", "articleVersion" DESC
      ) latest
      WHERE transport->>'state' = 'applicable'
        OR (transport->>'state' = 'unknown' AND (
          transport->>'requireForDispatch' = 'true' OR transport->'declarations'->0 IS NOT NULL
        ))`,
  };
}
