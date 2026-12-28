import { authorizedOrderIntake } from "../../platform/tenancy/order-intake.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  resolveLocalizedField,
  resolveLocalizedName,
  resolveVariantContentField,
  resolveVariantContentName,
  type ContentLanguageConfig,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import { DomainError } from "../../shared.ts";
import {
  contentLanguages,
  requireContentLanguage,
  variantGroupsForArticles,
} from "./localized-content.ts";
import { requireInventoryAccess } from "./service.ts";

type OfferReference = { itemId: string } | { articleId: string };

export const offerContentLanguages = contentLanguages;

async function articleTextDefaults<
  Purpose extends "salesDescription" | "purchaseDescription",
>(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
  language: string,
  config: ContentLanguageConfig,
  purpose: Purpose,
) {
  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const { defaultLanguage } = config;
  const [articles, content, parentByArticle] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...where, id: { in: articleIds } },
      select: { id: true, name: true, unit: true, canonicalNameLanguage: true },
    }),
    tx.inventoryArticleContent.findMany({
      where: {
        ...where,
        articleId: { in: articleIds },
        locale: { in: [language, defaultLanguage] },
      },
      select: { articleId: true, locale: true, name: true, [purpose]: true },
    }),
    variantGroupsForArticles(tx, scope, articleIds),
  ]);
  const parentIds = [...new Set(parentByArticle.values())];
  const parentRows = parentIds.length ? await tx.inventoryVariantGroupContent.findMany({
    where: { ...where, groupId: { in: parentIds }, locale: { in: [language, defaultLanguage] } },
    select: { groupId: true, locale: true, name: true, [purpose]: true },
  }) : [];
  const parentContent = new Map<string, { locale: string; fields: { name: string | null; description: string | null } }[]>();
  for (const row of parentRows) {
    const entry = parentContent.get(row.groupId) ?? [];
    entry.push({ locale: row.locale, fields: { name: row.name, description: row[purpose] } });
    parentContent.set(row.groupId, entry);
  }
  const rowsByArticle = new Map<
    string,
    {
      locale: string;
      fields: { name: string | null; description: string | null };
    }[]
  >();
  for (const row of content) {
    const localized = {
      locale: row.locale,
      fields: { name: row.name, description: row[purpose] },
    };
    const existing = rowsByArticle.get(row.articleId);
    if (existing) existing.push(localized);
    else rowsByArticle.set(row.articleId, [localized]);
  }
  const byId = new Map(articles.map((article) => [article.id, article]));
  return articleIds.map((id) => {
    const article = byId.get(id);
    if (!article) throw new DomainError("NOT_FOUND", 404);

    const rows = rowsByArticle.get(id) ?? [];
    const groupId = parentByArticle.get(id);
    if (groupId) {
      const group = parentContent.get(groupId) ?? [];
      return {
        unit: article.unit,
        articleName: resolveVariantContentName(rows, group, language,
          { ...config, canonicalNameLanguage: article.canonicalNameLanguage }, article.name),
        description: resolveVariantContentField(rows, group, "description", language, defaultLanguage).value ?? null,
      };
    }
    const name = resolveLocalizedName(
      rows,
      language,
      { ...config, canonicalNameLanguage: article.canonicalNameLanguage },
      article.name,
    );
    const description = resolveLocalizedField(
      rows,
      "description",
      language,
      defaultLanguage,
    );
    return {
      unit: article.unit,
      articleName: name.value ?? article.name,
      description: description.value ?? null,
    };
  });
}

/** Sales defaults include only the selected localized name and sales-purpose text. */
export async function offerArticleTextDefaults(
  tx: DbTx,
  scope: Scope,
  references: OfferReference[],
  requestedLanguage?: string,
) {
  if (references.length && !authorizedOrderIntake(tx, scope)) await requireInventoryAccess(tx, scope);
  const config = await contentLanguages(tx, scope);
  const language = requestedLanguage ?? config.defaultLanguage;
  requireContentLanguage(config, language);
  if (!references.length) return { language, lines: [] };

  const stocks = references.flatMap((reference) =>
    "itemId" in reference ? [reference.itemId] : [],
  );
  const positions = stocks.length
    ? await tx.financeStockItem.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          id: { in: stocks },
        },
        select: { id: true, articleId: true, unit: true },
      })
    : [];
  const positionMap = new Map(positions.map((position) => [position.id, position]));
  const articleIds = references.map((reference) => {
    const id =
      "articleId" in reference
        ? reference.articleId
        : positionMap.get(reference.itemId)?.articleId;
    if (!id) throw new DomainError("NOT_FOUND", 404);
    return id;
  });
  const defaults = await articleTextDefaults(
    tx,
    scope,
    articleIds,
    language,
    config,
    "salesDescription",
  );
  return {
    language,
    lines: defaults.map((line, index) => {
      const reference = references[index]!;
      const position =
        "itemId" in reference ? positionMap.get(reference.itemId) : undefined;
      return { ...line, unit: position?.unit ?? line.unit };
    }),
  };
}

/** Contract for AP02. Procurement owns its own authorization and snapshots. */
export async function purchaseArticleTextDefaults(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
  requestedLanguage?: string,
) {
  if (articleIds.length) await requireInventoryAccess(tx, scope);
  const config = await contentLanguages(tx, scope);
  const language = requestedLanguage ?? config.defaultLanguage;
  requireContentLanguage(config, language);
  const defaults = articleIds.length
    ? await articleTextDefaults(
        tx,
        scope,
        articleIds,
        language,
        config,
        "purchaseDescription",
      )
    : [];
  return {
    language,
    lines: defaults.map(({ unit: _unit, ...line }) => line),
  };
}
