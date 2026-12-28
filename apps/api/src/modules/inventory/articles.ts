import { readStockLocations, withStockAvailability, readTrackingAvailability } from "./stock-balances.ts";
import {
  articleLocationSettings,
  resolvePositionLocation,
  validateLegacyLocation,
} from "./stock-location-preferences.ts";
import { z } from "zod";
import { articleEffectiveCategories, effectiveVariantMaster } from "./variant-effective.ts";
import { type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { inventoryLookupKey } from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { assertLogisticsPackagesMatchUnits } from "./article-logistics.ts";
import {
  activateNewArticle,
  articleMasterColumnsSelect,
  masterDetails,
  masterWrite,
} from "./article-master.ts";
import { articleOperations } from "./article-policy.ts";
import { withPhysicalStockBalance } from "./service.ts";
import { stockTransitQuantity } from "./stock-transit-quantity.ts";
import {
  planLocalizedContent,
  readArticleContent,
  readArticleGroupContent,
  contentLanguages,
  writeArticleContent,
} from "./localized-content.ts";
import {
  createArticleInput,
  createPositionInput,
  patchArticleInput,
} from "./article-schemas.ts";
import type { conversionQuery } from "./identity-schemas.ts";
import {
  applyCategoryAssignments,
  planCategoryAssignments,
} from "./article-categories.ts";
import {
  listIdentifiers,
  lookupArticleId,
  replaceIdentifiers,
  requireDistinctPackagingKeys,
  requireFreeSku,
  validatePrimaryGtin,
} from "./identifiers.ts";
import {
  articleUnits,
  convertArticleQuantity,
  effectiveBaseUnit,
  materializeBaseUnit,
  replaceArticleUnits,
} from "./units.ts";

import {
  readArticleMakerLinks,
  validateNewArticleMakerLinks,
} from "./article-manufacturer.ts";
import {
  applyArticleTags,
  planArticleTags,
  readArticleClassification,
  validateNewItemGroup,
} from "./article-classification.ts";

import {
  applyArticleAttributeChanges,
  effectiveArticleAttributes,
  requireEditableArticleAttributes,
} from "./article-attributes.ts";

const scopeFilter = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const identity = {
  id: true,
  sku: true,
  name: true,
  canonicalNameLanguage: true,
  unit: true,
  ean: true,
  version: true,
  baseUnitCode: true,
  trackingMode: true,
  manufacturerId: true,
  brandId: true,
  manufacturerPartNumber: true,
  itemGroupId: true,
  ...articleMasterColumnsSelect,
} as const;
async function articleFor(tx: DbTx, scope: Scope, id: string) {
  const article = await tx.inventoryArticle.findFirst({
    where: { ...scopeFilter(scope), id },
    select: identity,
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  return article;
}

export async function ensureArticle(tx: DbTx, scope: Scope, id: string) {
  await articleFor(tx, scope, id);
}

export async function articleDetails(tx: DbTx, scope: Scope, id: string) {
  const article = await articleFor(tx, scope, id);
  const where = { ...scopeFilter(scope), articleId: id };
  const positions = await tx.financeStockItem.findMany({
    where,
    select: {
      id: true,
      location: true,
      stockLocationId: true,
      onHand: true,
      reserved: true,
      blocked: true,
      inspectionOnHand: true,
    },
    orderBy: [{ location: "asc" }, { id: "asc" }],
  });
  // Transfers and positions are projected under the same Inventory project lock.
  const inTransit = await stockTransitQuantity(tx, scope, id);
  const projectPhysicalOnHand = positions.reduce(
    (total, { onHand, inspectionOnHand }) => total + onHand + inspectionOnHand,
    inTransit,
  );
  const stockLocations = await readStockLocations(tx, scope, positions);
  const availability = await readTrackingAvailability(tx, scope, positions, true);
  const assignments = await tx.inventoryArticleCategory.findMany({
    where,
    select: { categoryId: true, isPrimary: true },
    orderBy: { categoryId: "asc" },
  });
  const categoryIds = assignments.map(({ categoryId }) => categoryId);
  const primaryCategoryId =
    assignments.find(({ isPrimary }) => isPrimary)?.categoryId ?? null;
  const [effectiveCategories, effectiveMaster] = await Promise.all([
    articleEffectiveCategories(tx, scope, id),
    effectiveVariantMaster(tx, scope, article),
  ]);
  const attributes = await effectiveArticleAttributes(
    tx,
    scope,
    id,
    effectiveCategories.categoryIds,
    effectiveCategories.primaryCategoryId,
  );
  const {
    id: articleId,
    sku,
    name,
    canonicalNameLanguage,
    unit,
    ean,
    version,
    baseUnitCode: _base,
    manufacturerId,
    brandId,
    manufacturerPartNumber,
    itemGroupId,
    ...master
  } = article;
  return {
    id: articleId,
    sku,
    name,
    unit,
    ean,
    version,
    manufacturerId,
    brandId,
    manufacturerPartNumber,
    itemGroupId,
    master: await masterDetails(tx, scope, master),
    ...(await readArticleContent(tx, scope, {
      id: articleId,
      canonicalNameLanguage,
    })),
    attributeQuality: attributes.quality,
    ...(await readArticleMakerLinks(tx, scope, effectiveMaster)),
    ...(await readArticleClassification(tx, scope, article)),
    baseUnitCode: effectiveBaseUnit(article),
    identifiers: await listIdentifiers(tx, scope, id),
    units: await articleUnits(tx, scope, id),
    categoryIds,
    primaryCategoryId,
    ...(await articleLocationSettings(tx, scope, id)),
    trackingMode: article.trackingMode as "none" | "lot" | "serial",
    inTransit,
    projectPhysicalOnHand,
    positions: positions.map((row) => {
      const balance = availability.get(row.id);
      const { stockLocationId, ...position } = withStockAvailability(row, stockLocations, balance);
      return {
        ...withPhysicalStockBalance(position), locationId: stockLocationId, expiredOnHand: balance?.expiredOnHand ?? 0,
        ...(balance?.channelBound ? { channelBound: balance.channelBound } : {}),
        ...(balance?.countConflict ? { countConflict: true } : {}),
      };
    }),
  };
}

async function addPosition(
  tx: DbTx,
  scope: Scope,
  article: Awaited<ReturnType<typeof articleFor>>,
  input: z.infer<typeof createPositionInput>,
) {
  const reason = articleOperations(article).stock;
  if (reason) throw new DomainError(reason, 409);
  const { id: articleId, sku, unit, name: variant } = article;
  const { location, stockLocationId } = await resolvePositionLocation(
    tx,
    scope,
    articleId,
    input,
  );
  const previous = await tx.financeStockItem.findFirst({
    where: { ...scopeFilter(scope), sku, location },
    select: { articleId: true },
  });
  if (previous?.articleId === articleId) return;
  if (previous) throw new DomainError("STOCK_POSITION_CONFLICT", 409);
  if (!stockLocationId) await validateLegacyLocation(tx, scope, location);
  const position = await tx.financeStockItem.create({
    data: {
      ...ids(scope),
      articleId,
      sku,
      unit,
      variant,
      location,
      stockLocationId,
    },
    select: { id: true },
  });
  await audit(tx, scope, "inventory.position.created", position.id, {
    articleId,
  });
}

export async function insertArticle(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof createArticleInput>,
) {
  const {
    location,
    baseUnitCode,
    unit: legacyUnit,
    tagIds,
    categoryIds,
    primaryCategoryId,
    attributes,
    master,
    activate,
    content,
    ...fields
  } = input;
  await requireFreeSku(tx, scope, fields.sku);
  await validatePrimaryGtin(tx, scope, fields.ean);
  await validateNewArticleMakerLinks(tx, scope, fields);
  await validateNewItemGroup(tx, scope, fields.itemGroupId);
  const tagChanges = await planArticleTags(tx, scope, null, tagIds);
  if (master?.articleType === "bundle" && baseUnitCode !== "piece")
    throw new DomainError("INVENTORY_BUNDLE_BASE_UNIT", 422);
  if (baseUnitCode !== undefined) {
    if (legacyUnit !== undefined && legacyUnit !== baseUnitCode)
      throw new DomainError("INVENTORY_UNIT_INVALID", 400);
    await materializeBaseUnit(tx, scope, baseUnitCode);
  }
  const unit = baseUnitCode ?? legacyUnit;
  if (!unit) throw new DomainError("INVENTORY_UNIT_INVALID", 400);
  const masterFields = await masterWrite(tx, scope, master ?? {});
  const localized = content
    ? await planLocalizedContent(
        tx,
        scope,
        "article",
        null,
        fields.name,
        content,
      )
    : null;
  const article = await tx.inventoryArticle.create({
    data: {
      ...ids(scope),
      ...fields,
      ...masterFields,
      ...localized?.master,
      lifecycle: "draft",
      unit,
      baseUnitCode,
    },
    select: identity,
  });
  if (localized)
    await writeArticleContent(tx, scope, article.id, localized.rows);
  const assignments = await planCategoryAssignments(tx, scope, article.id, {
    categoryIds,
    primaryCategoryId,
  });
  if (assignments)
    await applyCategoryAssignments(tx, scope, article.id, assignments);
  if (attributes)
    await applyArticleAttributeChanges(tx, scope, article.id, attributes);
  if (tagChanges) await applyArticleTags(tx, scope, article.id, tagChanges);
  const saved = activate
    ? await activateNewArticle(tx, scope, article.id)
    : article;
  if (location !== undefined) await addPosition(tx, scope, saved, { location });
  await audit(tx, scope, "inventory.article.created", article.id, {
    lifecycle: saved.lifecycle,
  });
  return saved;
}

export async function createArticle(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof createArticleInput>,
) {
  const article = await insertArticle(tx, scope, input);
  return articleDetails(tx, scope, article.id);
}

export async function createPosition(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof createPositionInput>,
) {
  const article = await articleFor(tx, scope, id);
  await addPosition(tx, scope, article, input);
  return articleDetails(tx, scope, id);
}

export async function patchArticle(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof patchArticleInput>,
) {
  const {
    version,
    variantGroupVersion,
    groupContentRevision,
    categoryIds,
    primaryCategoryId,
    identifiers,
    units,
    tagIds,
    attributes,
    master,
    content,
    ...changes
  } = input;
  const article = await articleFor(tx, scope, id);
  if (article.version !== version)
    throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  if (content && groupContentRevision) {
    const { languages } = await contentLanguages(tx, scope);
    const group = await readArticleGroupContent(tx, scope, id, languages);
    if (group?.revision !== groupContentRevision)
      throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  }

  if (changes.ean !== undefined && changes.ean !== article.ean)
    await validatePrimaryGtin(tx, scope, changes.ean, id);
  await validateNewArticleMakerLinks(tx, scope, changes, article);
  await validateNewItemGroup(
    tx,
    scope,
    changes.itemGroupId,
    article.itemGroupId,
  );
  const tagChanges = await planArticleTags(tx, scope, id, tagIds);
  if (attributes)
    await requireEditableArticleAttributes(tx, scope, id, attributes, variantGroupVersion);
  const scoped = scopeFilter(scope);
  const assignmentChanges = await planCategoryAssignments(tx, scope, id, {
    categoryIds,
    primaryCategoryId,
  });
  const masterFields = master
    ? await masterWrite(tx, scope, master, article)
    : {};
  const localized = content
    ? await planLocalizedContent(
        tx,
        scope,
        "article",
        article,
        changes.name,
        content,
      )
    : null;
  const update = { ...changes, ...masterFields, ...localized?.master };
  const { count } = await tx.inventoryArticle.updateMany({
    where: { ...scoped, id, version },
    data: { ...update, version: { increment: 1 } },
  });
  if (!count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  if (update.name !== undefined) {
    await tx.financeStockItem.updateMany({
      where: { ...scoped, articleId: id },
      data: { variant: update.name },
    });
  }
  if (localized) await writeArticleContent(tx, scope, id, localized.rows);
  if (assignmentChanges) {
    await applyCategoryAssignments(tx, scope, id, assignmentChanges);
  }
  if (attributes) await applyArticleAttributeChanges(tx, scope, id, attributes);
  if (tagChanges) await applyArticleTags(tx, scope, id, tagChanges);
  if (units !== undefined) {
    await replaceArticleUnits(tx, scope, article, units);
    await assertLogisticsPackagesMatchUnits(tx, scope, id);
  }
  if (
    identifiers !== undefined ||
    units !== undefined ||
    changes.ean !== undefined
  ) {
    const baseCode = effectiveBaseUnit(article);
    const unitCodes = new Set(
      (await articleUnits(tx, scope, id)).map((entry) => entry.unitCode),
    );
    if (baseCode) unitCodes.add(baseCode);
    const finalIdentifiers =
      identifiers ?? (await listIdentifiers(tx, scope, id));
    const finalEan = changes.ean === undefined ? article.ean : changes.ean;
    requireDistinctPackagingKeys(
      { ...article, ean: finalEan },
      baseCode,
      finalIdentifiers,
    );
    if (identifiers !== undefined) {
      // Effective legacy base codes are virtual until a referencing record requires them.
      if (baseCode && identifiers.some((entry) => entry.unitCode === baseCode))
        await materializeBaseUnit(tx, scope, baseCode);
      await replaceIdentifiers(tx, scope, article, identifiers, unitCodes);
    } else if (
      finalIdentifiers.some(
        ({ unitCode }) => unitCode && !unitCodes.has(unitCode),
      )
    ) {
      throw new DomainError("INVENTORY_UNIT_IN_USE", 409);
    }
  }
  await audit(tx, scope, "inventory.article.updated", id, {
    fields: Object.keys(update),
    categoryAssignmentsChanged: categoryIds !== undefined,
    primaryCategoryChanged:
      assignmentChanges !== null &&
      assignmentChanges.previousPrimaryId !==
        assignmentChanges.primaryCategoryId,
    identifiersChanged: identifiers !== undefined,
    unitsChanged: units !== undefined,
    attributesChanged:
      attributes?.map(({ definitionId }) => definitionId) ?? [],
    articleTagsChanged:
      tagChanges !== null &&
      (tagChanges.added.length > 0 || tagChanges.removed.length > 0),
  });
  return articleDetails(tx, scope, id);
}

export async function findArticleByCode(tx: DbTx, scope: Scope, code: string) {
  const articleId = await lookupArticleId(tx, scope, code);
  const article = await articleDetails(tx, scope, articleId);
  const key = inventoryLookupKey(code);
  const matchingUnits = new Set(
    article.identifiers
      .filter(({ value }) => inventoryLookupKey(value) === key)
      .map(({ unitCode }) => unitCode ?? article.baseUnitCode),
  );
  if (
    inventoryLookupKey(article.sku) === key ||
    (article.ean !== null && inventoryLookupKey(article.ean) === key)
  ) {
    matchingUnits.add(article.baseUnitCode);
  }
  if (matchingUnits.size > 1)
    throw new DomainError("INVENTORY_LOOKUP_AMBIGUOUS", 409);
  return {
    ...article,
    matchedUnitCode: [...matchingUnits][0] ?? article.baseUnitCode,
  };
}

export async function convertUnits(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof conversionQuery>,
) {
  return convertArticleQuantity(
    tx,
    scope,
    await articleFor(tx, scope, id),
    input,
  );
}
