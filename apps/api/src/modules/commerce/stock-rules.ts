import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceStockPolicy, type commerceStockRuleInput } from "../../../../../packages/schemas/src/commerce-stock.ts";
import type { z } from "zod";
import { audit, DomainError, hash } from "../../shared.ts";
import { commerceCatalogReferences, requireInventoryAccess } from "../inventory/contract.ts";
import { commerceTenant } from "./contract.ts";
import { getListing } from "./catalog.ts";
import { readChannel } from "./records.ts";

export async function effectiveStockPolicy(tx: DbTx, scope: Scope, channelId: string, articleId: string) {
  const rows = await tx.commerceStockRule.findMany({ where: {
    ...commerceTenant(scope), channelId, OR: [{ articleId: null }, { articleId }],
  } });
  const channel = rows.find(row => row.articleId === null);
  const article = rows.find(row => row.articleId === articleId);
  const base = commerceStockPolicy.parse(channel?.policy ?? {});
  const overrides = commerceStockPolicy.parse(article?.policy ?? {});
  const policy = { ...base, ...overrides };
  return { ...policy, revision: hash([channel?.revision, article?.revision, policy]) };
}

export async function stockListingPolicy(tx: DbTx, scope: Scope, channelId: string, listingId: string, reader: "member" | "authorized-connector" = "member") {
  const listing = await getListing(tx, scope, listingId);
  if (listing.channelId !== channelId || listing.status !== "active" || listing.desiredState !== "published")
    throw new DomainError("NOT_FOUND", 404);
  const { articles } = await commerceCatalogReferences(tx, scope, [listing.articleId], [], reader);
  const article = articles[0];
  if (!article?.saleAllowed) throw new DomainError("NOT_FOUND", 404);
  const candidates = await tx.commerceArticleAssignment.findMany({ where: {
    ...commerceTenant(scope), channelId, OR: [
      { subjectKind: "article", subjectId: article.id },
      ...(article.variantGroupId ? [{ subjectKind: "variant-group", subjectId: article.variantGroupId }] : []),
    ],
  } });
  const direct = candidates.find(row => row.subjectKind === "article" && row.status !== "removed");
  const assignment = direct ?? candidates.find(row => row.subjectKind === "variant-group");
  if (assignment?.status !== "active") throw new DomainError("NOT_FOUND", 404);
  if (reader === "authorized-connector") {
    const channel = await readChannel(tx, scope, channelId);
    if (!listing.externalListingId || await tx.commerceListing.findFirst({ where: {
      ...commerceTenant(scope), id: { not: listing.id }, status: "active", desiredState: "published",
      externalListingId: listing.externalListingId, channel: { accountId: channel.accountId },
    } })) throw new DomainError("NOT_FOUND", 404);
  }
  return { listing, ...await effectiveStockPolicy(tx, scope, channelId, article.id) };
}

export async function readStockRule(tx: DbTx, scope: Scope, channelId: string, articleId?: string) {
  await requireInventoryAccess(tx, scope);
  await readChannel(tx, scope, channelId);
  const rule = await tx.commerceStockRule.findFirst({ where: { ...commerceTenant(scope), channelId, articleId: articleId ?? null } });
  return { revision: rule?.revision ?? 0, policy: commerceStockPolicy.parse(rule?.policy ?? {}) };
}

export async function saveStockRule(tx: DbTx, scope: Scope, channelId: string, input: z.infer<typeof commerceStockRuleInput>) {
  await requireInventoryAccess(tx, scope, true);
  await readChannel(tx, scope, channelId);
  const tenant = commerceTenant(scope);
  const { policy, expectedRevision, articleId = null } = input;
  const identity = { ...tenant, channelId, articleId };
  const previous = await tx.commerceStockRule.findFirst({ where: identity });
  if ((previous?.revision ?? 0) !== expectedRevision) throw new DomainError("STALE_VERSION", 409);
  if (articleId && !await tx.inventoryArticle.findFirst({ where: { ...tenant, id: articleId } }))
    throw new DomainError("NOT_FOUND", 404);
  if (policy.warehouseIds && await tx.inventoryWarehouse.count({ where: {
    ...tenant, id: { in: policy.warehouseIds }, active: true, type: "standard",
  } }) !== policy.warehouseIds.length) throw new DomainError("NOT_FOUND", 404);
  if (policy.stockLocationIds && await tx.inventoryStockLocation.count({ where: {
    ...tenant, id: { in: policy.stockLocationIds }, active: true, OR: [{ zone: null }, { zone: { not: "quarantine" } }],
    ...(policy.warehouseIds && { warehouseId: { in: policy.warehouseIds } }),
  } }) !== policy.stockLocationIds.length) throw new DomainError("NOT_FOUND", 404);
  const row = previous
    ? await tx.commerceStockRule.update({ where: { id: previous.id }, data: { policy, revision: { increment: 1 } } })
    : await tx.commerceStockRule.create({ data: { ...ids(scope), ...identity, policy } });
  await audit(tx, scope, "commerce.stock-rule.updated", row.id, { channelId, articleId, revision: row.revision });
  return { revision: row.revision, policy };
}
