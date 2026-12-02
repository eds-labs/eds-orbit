import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, canonical, DomainError } from "../../shared.ts";
import {
  attributeScope,
  definitionAttributeRules,
  normalizeAttributeDefault,
  readAttributeDefinitions,
  retainedDefaultOptions,
} from "./attribute-admin.ts";
import {
  categoryAttributeRuleView,
  type CategoryAttributeRulesInput,
  type CategoryAttributeRuleView,
} from "./attribute-admin-schemas.ts";
import {
  findCategoryAttributeRules,
  suggestAttributeValue,
  type CategoryAttributeSource,
} from "./attribute-resolution.ts";

async function categoryVersion(tx: DbTx, scope: Scope, id: string) {
  const category = await tx.inventoryCategory.findFirst({
    where: { ...attributeScope(scope), id },
    select: { version: true },
  });
  if (!category) throw new DomainError("NOT_FOUND", 404);
  return category.version;
}

const ruleFields = {
  definitionId: true,
  required: true,
  inherit: true,
  sortOrder: true,
  defaultValue: true,
} as const;

async function directRules(tx: DbTx, scope: Scope, categoryId: string) {
  const rows = await tx.inventoryCategoryAttribute.findMany({
    where: { ...attributeScope(scope), categoryId },
    orderBy: [{ sortOrder: "asc" }, { definitionId: "asc" }],
    select: ruleFields,
  });
  return rows.map((row) => categoryAttributeRuleView.parse(row));
}

type ArticleImpact = {
  affectedArticleCount: number;
  affectedArticles: { id: string; sku: string; name: string }[];
};

async function articleImpact(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  categoryId: string,
) {
  const [impact] = await tx.$queryRaw<ArticleImpact[]>`
    WITH RECURSIVE tree AS (
      SELECT id FROM "InventoryCategory"
        WHERE "workspaceId" = ${workspaceId}::uuid AND "projectId" = ${projectId}::uuid
          AND id = ${categoryId}::uuid
      UNION
      SELECT child.id FROM "InventoryCategory" child
        JOIN tree ON child."parentId" = tree.id
        WHERE child."workspaceId" = ${workspaceId}::uuid AND child."projectId" = ${projectId}::uuid
    ), matching AS (
      SELECT item.id, item.sku, item.name
      FROM "InventoryArticle" item
      WHERE item."workspaceId" = ${workspaceId}::uuid AND item."projectId" = ${projectId}::uuid
        AND EXISTS (
          SELECT 1 FROM "InventoryArticleCategory" link
            JOIN tree ON tree.id = link."categoryId"
            WHERE (link."workspaceId", link."projectId", link."articleId") =
              (item."workspaceId", item."projectId", item.id)
        )
    ), examples AS (
      SELECT id, sku, name FROM matching ORDER BY lower(sku), id LIMIT 25
    )
    SELECT (SELECT count(*)::int FROM matching) AS "affectedArticleCount",
      coalesce((SELECT jsonb_agg(to_jsonb(examples) ORDER BY lower(sku), id) FROM examples), '[]'::jsonb)
        AS "affectedArticles"
  `;
  return impact!;
}

async function withDefaultConflicts(
  tx: DbTx,
  scope: Scope,
  articles: ArticleImpact["affectedArticles"],
) {
  if (!articles.length) return [];
  const links = await tx.inventoryArticleCategory.findMany({
    where: {
      ...attributeScope(scope),
      articleId: { in: articles.map(({ id }) => id) },
    },
    select: { articleId: true, categoryId: true, isPrimary: true },
  });
  const sources = await findCategoryAttributeRules(tx, scope, [
    ...new Set(links.map(({ categoryId }) => categoryId)),
  ]);
  const definitions = await readAttributeDefinitions(tx, scope, [
    ...new Set(sources.map(({ definitionId }) => definitionId)),
  ]);
  const definitionsById = new Map(
    definitions.map((definition) => [definition.id, definition]),
  );
  const byCategory = new Map<string, CategoryAttributeSource[]>();
  for (const source of sources) {
    const category = byCategory.get(source.assignedCategoryId) ?? [];
    category.push(source);
    byCategory.set(source.assignedCategoryId, category);
  }
  const byArticle = new Map<string, typeof links>();
  for (const link of links) {
    const assignments = byArticle.get(link.articleId) ?? [];
    assignments.push(link);
    byArticle.set(link.articleId, assignments);
  }
  return articles.map((article) => {
    const assignments = byArticle.get(article.id) ?? [];
    const primary =
      assignments.find(({ isPrimary }) => isPrimary)?.categoryId ?? null;
    const byDefinition = new Map<string, CategoryAttributeSource[]>();
    for (const { categoryId } of assignments) {
      for (const source of byCategory.get(categoryId) ?? []) {
        const applicable = byDefinition.get(source.definitionId) ?? [];
        applicable.push(source);
        byDefinition.set(source.definitionId, applicable);
      }
    }
    let conflictCount = 0;
    for (const [definitionId, applicable] of byDefinition) {
      const def = definitionsById.get(definitionId);
      if (!def?.active) continue;
      const { conflict, invalid } = suggestAttributeValue(
        def.defaultValue,
        definitionAttributeRules(def),
        applicable,
        primary,
      );
      if (conflict || invalid) conflictCount += 1;
    }
    return { ...article, conflictCount };
  });
}

export async function categoryAttributeRulesDetails(
  tx: DbTx,
  scope: Scope,
  categoryId: string,
) {
  const version = await categoryVersion(tx, scope, categoryId);
  const rules = await directRules(tx, scope, categoryId);
  const overridden = new Set(rules.map(({ definitionId }) => definitionId));
  const inherited = (
    await findCategoryAttributeRules(tx, scope, [categoryId], false)
  )
    .filter(({ definitionId }) => !overridden.has(definitionId))
    .map(
      ({
        categoryId,
        categoryName,
        distance,
        definitionId,
        required,
        inherit,
        sortOrder,
        defaultValue,
      }) => ({
        ...categoryAttributeRuleView.parse({
          definitionId,
          required,
          inherit,
          sortOrder,
          defaultValue,
        }),
        categoryId,
        categoryName,
        distance,
      }),
    );
  const { affectedArticleCount, affectedArticles } = await articleImpact(
    tx,
    scope,
    categoryId,
  );
  return {
    categoryId,
    version,
    rules,
    inherited,
    affectedArticleCount,
    affectedArticles: await withDefaultConflicts(tx, scope, affectedArticles),
  };
}

function ruleWriteData(rule: CategoryAttributeRuleView) {
  return {
    required: rule.required,
    inherit: rule.inherit,
    sortOrder: rule.sortOrder,
    defaultValue:
      rule.defaultValue === null ? Prisma.DbNull : json(rule.defaultValue),
  };
}

export async function updateCategoryAttributeRules(
  tx: DbTx,
  scope: Scope,
  categoryId: string,
  input: CategoryAttributeRulesInput,
) {
  if ((await categoryVersion(tx, scope, categoryId)) !== input.version)
    throw new DomainError("CATEGORY_VERSION_CONFLICT", 409);
  const oldRules = await directRules(tx, scope, categoryId);
  const oldById = new Map(oldRules.map((rule) => [rule.definitionId, rule]));
  const nextIds = new Set(input.rules.map(({ definitionId }) => definitionId));
  const definitions = await readAttributeDefinitions(tx, scope, [...nextIds]);
  if (definitions.length !== nextIds.size)
    throw new DomainError("NOT_FOUND", 404);
  const byId = new Map(definitions.map((value) => [value.id, value]));

  const changed: CategoryAttributeRuleView[] = [];
  for (const inputRule of input.rules) {
    const current = oldById.get(inputRule.definitionId);
    const proposed = {
      ...inputRule,
      defaultValue: inputRule.defaultValue ?? null,
    };
    if (current && canonical(current) === canonical(proposed)) continue;
    const def = byId.get(inputRule.definitionId)!;
    if (!def.active)
      throw new DomainError("ATTRIBUTE_DEFINITION_INACTIVE", 409);
    if (
      !current ||
      canonical(current.defaultValue) !== canonical(proposed.defaultValue)
    )
      proposed.defaultValue = normalizeAttributeDefault(
        proposed.defaultValue,
        definitionAttributeRules(def),
        retainedDefaultOptions(current?.defaultValue ?? null),
      );
    if (!current || canonical(current) !== canonical(proposed))
      changed.push(proposed);
  }
  const removed = oldRules.filter(
    ({ definitionId }) => !nextIds.has(definitionId),
  );
  if (!changed.length && !removed.length)
    return categoryAttributeRulesDetails(tx, scope, categoryId);

  const category = await tx.inventoryCategory.updateMany({
    where: { ...attributeScope(scope), id: categoryId, version: input.version },
    data: { version: { increment: 1 } },
  });
  if (!category.count) throw new DomainError("CATEGORY_VERSION_CONFLICT", 409);
  const where = { ...attributeScope(scope), categoryId };
  if (removed.length)
    await tx.inventoryCategoryAttribute.deleteMany({
      where: {
        ...where,
        definitionId: { in: removed.map(({ definitionId }) => definitionId) },
      },
    });
  const added = changed.filter(
    ({ definitionId }) => !oldById.has(definitionId),
  );
  if (added.length)
    await tx.inventoryCategoryAttribute.createMany({
      data: added.map((rule) => ({
        ...ids(scope),
        categoryId,
        definitionId: rule.definitionId,
        ...ruleWriteData(rule),
      })),
    });
  for (const rule of changed) {
    if (oldById.has(rule.definitionId))
      await tx.inventoryCategoryAttribute.updateMany({
        where: { ...where, definitionId: rule.definitionId },
        data: ruleWriteData(rule),
      });
  }
  await audit(
    tx,
    scope,
    "inventory.category.attribute_rules.updated",
    categoryId,
    {
      changedDefinitionIds: changed.map(({ definitionId }) => definitionId),
      removedDefinitionIds: removed.map(({ definitionId }) => definitionId),
    },
  );
  return categoryAttributeRulesDetails(tx, scope, categoryId);
}
