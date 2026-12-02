import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inventoryLookupKey,
  isGtinForKind,
  isValidGtin,
  normalizeInventorySku,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { DomainError } from "../../shared.ts";
import type { identifierInput } from "./identity-schemas.ts";

const scopeOf = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const identifierFields = {
  id: true,
  kind: true,
  value: true,
  unitCode: true,
} as const;

export async function listIdentifiers(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  return tx.inventoryArticleIdentifier.findMany({
    where: { ...scopeOf(scope), articleId },
    orderBy: [{ kind: "asc" }, { value: "asc" }, { id: "asc" }],
    select: identifierFields,
  });
}

export function codeMatchesArticle(keys: Prisma.Sql) {
  return Prisma.sql`(
    inventory_lookup_key(article."sku") IN (${keys})
    OR (article."ean" IS NOT NULL AND inventory_lookup_key(article."ean") IN (${keys}))
    OR EXISTS (
      SELECT 1 FROM "InventoryArticleIdentifier" AS alias
      WHERE alias."workspaceId" = article."workspaceId"
        AND alias."projectId" = article."projectId" AND alias."articleId" = article."id"
        AND inventory_lookup_key(alias."value") IN (${keys})
    )
  )`;
}

async function match(
  tx: DbTx,
  scope: Scope,
  keys: string[],
  excludeId?: string,
) {
  const predicate = codeMatchesArticle(Prisma.join(keys));
  const excluded =
    excludeId === undefined
      ? Prisma.empty
      : Prisma.sql`AND article."id" <> ${excludeId}::uuid`;
  return tx.$queryRaw<{ id: string }[]>`
    SELECT article."id" FROM "InventoryArticle" AS article
    WHERE article."workspaceId" = ${scope.workspaceId}::uuid
      AND article."projectId" = ${scope.projectId}::uuid
      AND ${predicate} ${excluded}
    ORDER BY article."id" LIMIT 2
  `;
}

export async function lookupArticleId(tx: DbTx, scope: Scope, value: string) {
  const rows = await match(tx, scope, [inventoryLookupKey(value)]);
  if (rows.length === 0) throw new DomainError("NOT_FOUND", 404);
  if (rows.length !== 1)
    throw new DomainError("INVENTORY_LOOKUP_AMBIGUOUS", 409);
  return rows[0]!.id;
}

export async function requireFreeSku(tx: DbTx, scope: Scope, sku: string) {
  const normalization = normalizeInventorySku(sku);
  const [present] = await tx.$queryRaw<{ exists: boolean }[]>`
    SELECT EXISTS(
      SELECT 1 FROM "InventoryArticle"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
        AND inventory_normalize_sku("sku") = ${normalization}
    ) AS "exists"
  `;
  if (present?.exists) throw new DomainError("INVENTORY_SKU_CONFLICT", 409);
  await requireFreeCodes(tx, scope, [inventoryLookupKey(sku)]);
}

async function requireFreeCodes(
  tx: DbTx,
  scope: Scope,
  keys: string[],
  articleId?: string,
) {
  if (keys.length && (await match(tx, scope, keys, articleId)).length)
    throw new DomainError("INVENTORY_IDENTIFIER_CONFLICT", 409);
}

export async function validatePrimaryGtin(
  tx: DbTx,
  scope: Scope,
  ean: string | null | undefined,
  articleId?: string,
) {
  if (!ean) return;
  if (!isValidGtin(ean)) throw new DomainError("INVENTORY_GTIN_INVALID", 400);
  await requireFreeCodes(tx, scope, [inventoryLookupKey(ean)], articleId);
}

type ArticleCodes = { id: string; sku: string; ean: string | null };
type UnitIdentifier = { value: string; unitCode?: string | null };

export function requireDistinctPackagingKeys(
  article: ArticleCodes,
  baseUnitCode: string | null,
  identifiers: UnitIdentifier[],
) {
  const baseKeys = new Set([inventoryLookupKey(article.sku)]);
  if (article.ean !== null) baseKeys.add(inventoryLookupKey(article.ean));
  for (const { value, unitCode } of identifiers) {
    if (
      unitCode &&
      unitCode !== baseUnitCode &&
      baseKeys.has(inventoryLookupKey(value))
    )
      throw new DomainError("INVENTORY_IDENTIFIER_CONFLICT", 409);
  }
}

type Identifier = {
  id: string;
  kind: string;
  value: string;
  unitCode: string | null;
};
const same = (left: Identifier, right: Identifier) =>
  left.kind === right.kind &&
  left.value === right.value &&
  left.unitCode === right.unitCode;

export async function replaceIdentifiers(
  tx: DbTx,
  scope: Scope,
  article: { id: string },
  entries: z.infer<typeof identifierInput>[],
  validUnits: ReadonlySet<string>,
) {
  const where = { ...scopeOf(scope), articleId: article.id };
  const existing = new Map(
    (await listIdentifiers(tx, scope, article.id)).map((row) => [row.id, row]),
  );
  const keys = new Set<string>();
  const next = new Map<string, Identifier>();
  for (const entry of entries) {
    const id = entry.id ?? randomUUID();
    if (entry.id && (!existing.has(id) || next.has(id)))
      throw new DomainError("NOT_FOUND", 404);
    const unitCode = entry.unitCode ?? null;
    if (unitCode !== null && !validUnits.has(unitCode))
      throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 400);
    if (!isGtinForKind(entry.kind, entry.value))
      throw new DomainError("INVENTORY_GTIN_INVALID", 400);
    const key = inventoryLookupKey(entry.value);
    if (keys.has(key))
      throw new DomainError("INVENTORY_IDENTIFIER_CONFLICT", 409);
    keys.add(key);
    next.set(id, { id, kind: entry.kind, value: entry.value, unitCode });
  }
  const removed = [...existing]
    .filter(([id, entry]) => !next.has(id) || !same(entry, next.get(id)!))
    .map(([id]) => id);
  const added = [...next]
    .filter(
      ([id, entry]) => !existing.has(id) || !same(entry, existing.get(id)!),
    )
    .map(([, entry]) => entry);
  await requireFreeCodes(
    tx,
    scope,
    added.map(({ value }) => inventoryLookupKey(value)),
    article.id,
  );
  if (removed.length)
    await tx.inventoryArticleIdentifier.deleteMany({
      where: { ...where, id: { in: removed } },
    });
  if (added.length)
    await tx.inventoryArticleIdentifier.createMany({
      data: added.map((entry) => ({ ...where, ...entry })),
    });
}
