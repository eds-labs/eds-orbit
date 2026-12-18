import { Prisma } from "../../../../../packages/db/src/index.ts";
import {
  inventoryLookupKey,
  normalizeInventorySku,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { codeMatchesArticle } from "./identifiers.ts";

/** Shared AP01 identity expression. The caller supplies the scoped article alias. */
export function articleIdentitySearch(q: string) {
  const normalized = normalizeInventorySku(q);
  return Prisma.sql`(
    strpos(inventory_normalize_sku(article."sku"), ${normalized}) > 0
    OR strpos(lower(article."name"), lower(${q})) > 0
    OR strpos(article."ean", ${q}) > 0
    OR strpos(lower(article."manufacturerPartNumber"), lower(${q})) > 0
    OR ${exactArticleCode(q)}
    OR EXISTS (
      SELECT 1 FROM "InventoryArticleIdentifier" AS alias
      WHERE alias."workspaceId" = article."workspaceId"
        AND alias."projectId" = article."projectId" AND alias."articleId" = article."id"
        AND strpos(inventory_normalize_sku(alias."value"), ${normalized}) > 0
    )
  )`;
}

export function exactArticleCode(q: string) {
  return codeMatchesArticle(Prisma.sql`${inventoryLookupKey(q)}`);
}
