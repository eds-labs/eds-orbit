import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  attributeChangeSchema,
  attributeValueSchema,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { canonical, DomainError } from "../../shared.ts";
import { readAttributeDefinitions } from "./attribute-admin.ts";
import {
  attributeDefinitionView,
  attributeGroupView,
} from "./attribute-admin-schemas.ts";
import { planCategoryAssignments } from "./article-categories.ts";
import {
  articleAttributeRecords,
  attributeScope as projectScope,
  attributeValueData,
  checkedAttributeValue,
  groupAttributeRecords,
} from "./attribute-records.ts";
import {
  attributeState,
  fixedAttributeValue,
  variantAttributeContext,
} from "./variant-attribute-resolution.ts";
import { articleEffectiveCategories } from "./variant-effective.ts";
import {
  findCategoryAttributeRules,
  type CategoryAttributeSource,
} from "./attribute-resolution.ts";

const uuid = z.uuid().transform((id) => id.toLowerCase());
export const articleAttributeQuery = z.strictObject({
  categoryIds: z
    .string()
    .max(18_500)
    .transform((value) => (value === "" ? [] : value.split(",")))
    .pipe(
      z
        .array(uuid)
        .max(500)
        .refine((ids) => ids.length === new Set(ids).size),
    )
    .optional(),
  primaryCategoryId: z
    .union([z.literal("null").transform(() => null), uuid])
    .optional(),
});
const articleAttributeChange = attributeChangeSchema
  .extend({ mode: z.literal("empty").optional() })
  .refine(
    ({ mode, value }) => !mode || value === null,
    "An empty override does not have a typed value",
  );
type ArticleAttributeChange = z.output<typeof articleAttributeChange>;
export const articleAttributeChanges = z
  .array(articleAttributeChange)
  .max(200)
  .refine(
    (changes) =>
      new Set(changes.map(({ definitionId }) => definitionId)).size ===
      changes.length,
    "An article attribute may be changed once in each request",
  );
export const attributeQuality = z.enum(["complete", "incomplete", "conflict"]);
const issueSchema = z.enum([
  "missing-required",
  "archived-definition",
  "archived-option",
  "invalid-value",
]);
export const articleAttributesView = z.strictObject({
  defaultLocale: z.string(),
  quality: attributeQuality,
  variantGroupId: z.uuid().nullable(),
  variantGroupVersion: z.int().positive().nullable(),
  items: z.array(
    z.strictObject({
      definition: attributeDefinitionView,
      group: attributeGroupView,
      value: attributeValueSchema.nullable(),
      valueVersion: z.int().positive().nullable(),
      origin: z.enum(["fixed", "own", "empty", "group", "category", "missing"]),
      ownValue: attributeValueSchema.nullable(),
      inheritedValue: attributeValueSchema.nullable(),
      sourceGroupId: z.uuid().nullable(),
      sourceGroupVersion: z.int().positive().nullable(),
      identityLocked: z.boolean(),
      suggested: attributeValueSchema.nullable(),
      required: z.boolean(),
      conflict: z.boolean(),
      sources: z.array(
        z.strictObject({
          categoryId: z.uuid(),
          categoryName: z.string(),
          distance: z.int().nonnegative(),
        }),
      ),
      issue: issueSchema.nullable(),
    }),
  ),
});
type ArticleAttributeView = z.output<typeof articleAttributesView>;
async function storedValues(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  definitionIds?: string[],
) {
  const records = await articleAttributeRecords(
    tx,
    scope,
    [articleId],
    definitionIds,
  );
  return new Map(records.map((stored) => [stored.row.definitionId, stored]));
}

function sourceSummary(sources: CategoryAttributeSource[]) {
  const closest = new Map<string, CategoryAttributeSource>();
  for (const source of sources) {
    if (
      (closest.get(source.categoryId)?.distance ?? Infinity) > source.distance
    )
      closest.set(source.categoryId, source);
  }
  return [...closest.values()]
    .sort(
      (a, b) =>
        a.distance - b.distance || a.categoryName.localeCompare(b.categoryName),
    )
    .map(({ categoryId, categoryName, distance }) => ({
      categoryId,
      categoryName,
      distance,
    }));
}

export async function effectiveArticleAttributes(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  categoryIds: readonly string[],
  primaryCategoryId: string | null,
): Promise<ArticleAttributeView> {
  const [values, sources, project, variant] = await Promise.all([
    storedValues(tx, scope, articleId),
    findCategoryAttributeRules(tx, scope, categoryIds),
    tx.project.findFirst({
      where: { id: scope.projectId, workspaceId: scope.workspaceId },
      select: { language: true },
    }),
    variantAttributeContext(tx, scope, articleId),
  ]);
  const [defaults, suppression] = variant
    ? await Promise.all([
        groupAttributeRecords(tx, scope, variant.id),
        tx.inventoryVariantAttributeEmpty.findMany({
          where: { ...projectScope(scope), articleId },
          select: { definitionId: true },
        }),
      ])
    : [new Map(), []];
  const suppressed = new Set(
    suppression.map(({ definitionId }) => definitionId),
  );
  const variantGroupId = variant?.id ?? null;
  const variantGroupVersion = variant?.version ?? null;
  const rules = new Map<string, CategoryAttributeSource[]>();
  for (const source of sources) {
    const current = rules.get(source.definitionId) ?? [];
    current.push(source);
    rules.set(source.definitionId, current);
  }
  const definitionIds = [
    ...new Set([
      ...values.keys(),
      ...rules.keys(),
      ...defaults.keys(),
      ...suppressed,
      ...(variant?.axisIds ?? []),
    ]),
  ];
  if (!definitionIds.length)
    return {
      defaultLocale: project?.language ?? "en",
      items: [],
      quality: "complete",
      variantGroupId,
      variantGroupVersion,
    };
  const definitions = await readAttributeDefinitions(tx, scope, definitionIds);
  const groups = await tx.inventoryAttributeGroup.findMany({
    where: {
      ...projectScope(scope),
      id: { in: definitions.map(({ groupId }) => groupId) },
    },
  });
  const groupsById = new Map(
    groups.map((group) => [
      group.id,
      attributeGroupView.parse({
        id: group.id,
        code: group.code,
        name: group.name,
        description: group.description,
        active: group.active,
        sortOrder: group.sortOrder,
        version: group.version,
        translations: group.translations,
        createdAt: group.createdAt.toISOString(),
        updatedAt: group.updatedAt.toISOString(),
      }),
    ]),
  );
  const items = definitions
    .map((definition) => {
      const currentRules = rules.get(definition.id) ?? [];
      const stored = values.get(definition.id);
      const inherited = defaults.get(definition.id);
      return {
        definition,
        group: groupsById.get(definition.groupId)!,
        ...attributeState({
          definition,
          categoryRules: currentRules,
          primaryCategoryId,
          variant: Boolean(variant),
          fixed: variant
            ? fixedAttributeValue(
                variant.axisIds,
                variant.optionIds,
                definition.id,
              )
            : undefined,
          own: stored && { value: stored.value, version: stored.row.version },
          empty: suppressed.has(definition.id),
          inherited: inherited && {
            value: inherited.value,
            version: inherited.row.version,
          },
        }),
        sourceGroupId: variantGroupId,
        sourceGroupVersion: variantGroupVersion,
        sources: sourceSummary(currentRules),
        effectiveOrder: currentRules.length
          ? Math.min(...currentRules.map(({ sortOrder }) => sortOrder))
          : definition.sortOrder,
      };
    })
    .sort(
      (a, b) =>
        a.group.sortOrder - b.group.sortOrder ||
        a.group.code.localeCompare(b.group.code) ||
        a.effectiveOrder - b.effectiveOrder ||
        a.definition.code.localeCompare(b.definition.code),
    )
    .map(({ effectiveOrder: _, ...item }) => item);
  const quality = items.some(
    ({ conflict, issue }) =>
      conflict || (issue !== null && issue !== "missing-required"),
  )
    ? "conflict"
    : items.some(({ issue }) => issue === "missing-required")
      ? "incomplete"
      : "complete";
  return {
    defaultLocale: project?.language ?? "en",
    items,
    quality,
    variantGroupId,
    variantGroupVersion,
  };
}

export async function readEffectiveArticleAttributes(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  query: z.output<typeof articleAttributeQuery>,
) {
  const exists = await tx.inventoryArticle.findFirst({
    where: { ...projectScope(scope), id: articleId },
    select: { id: true },
  });
  if (!exists) throw new DomainError("NOT_FOUND", 404);
  const assigned = await articleEffectiveCategories(tx, scope, articleId);
  const preview = await planCategoryAssignments(tx, scope, articleId, query);
  return effectiveArticleAttributes(
    tx,
    scope,
    articleId,
    query.categoryIds ?? assigned.categoryIds,
    preview ? preview.primaryCategoryId : assigned.primaryCategoryId,
  );
}

export async function requireEditableArticleAttributes(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  changes: ArticleAttributeChange[],
  expectedGroupVersion?: number,
) {
  const variant = await variantAttributeContext(tx, scope, articleId);
  if (
    changes.some(({ definitionId }) => variant?.axisIds.includes(definitionId))
  )
    throw new DomainError("INVENTORY_VARIANT_AXIS_LOCKED", 409);
  if (!variant && changes.some(({ mode }) => mode === "empty"))
    throw new DomainError("INVENTORY_VARIANT_REQUIRED", 400);
  if (
    expectedGroupVersion !== undefined &&
    expectedGroupVersion !== variant?.version
  )
    throw new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
}

export async function applyArticleAttributeChanges(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  changes: readonly ArticleAttributeChange[],
) {
  if (!changes.length) return;
  const definitionIds = changes.map(({ definitionId }) => definitionId);
  const [definitions, existing] = await Promise.all([
    readAttributeDefinitions(tx, scope, definitionIds),
    storedValues(tx, scope, articleId, definitionIds),
  ]);
  const definitionsById = new Map(
    definitions.map((definition) => [definition.id, definition]),
  );
  const variant = await variantAttributeContext(tx, scope, articleId);
  for (const { definitionId, value, mode } of changes) {
    const definition = definitionsById.get(definitionId);
    if (!definition) throw new DomainError("NOT_FOUND", 404);
    const stored = existing.get(definitionId);
    const where = { ...projectScope(scope), articleId, definitionId };
    if (mode === "empty") {
      if (!variant) throw new DomainError("INVENTORY_VARIANT_REQUIRED", 400);
      if (!definition.active)
        throw new DomainError("ATTRIBUTE_DEFINITION_INACTIVE", 409);
      if (stored) await tx.inventoryArticleAttribute.deleteMany({ where });
      await tx.inventoryVariantAttributeEmpty.createMany({
        data: where,
        skipDuplicates: true,
      });
      continue;
    }
    if (variant) await tx.inventoryVariantAttributeEmpty.deleteMany({ where });
    if (value === null) {
      if (stored) await tx.inventoryArticleAttribute.deleteMany({ where });
      continue;
    }
    if (stored?.value && canonical(stored.value) === canonical(value)) continue;
    const normalized = checkedAttributeValue(
      value,
      definition,
      stored?.optionIds,
    );
    const data = attributeValueData(normalized);
    const previousId = stored?.row.id;
    const saved = previousId
      ? await tx.inventoryArticleAttribute.update({
          where: { id: previousId },
          data: { ...data, updatedAt: new Date(), version: { increment: 1 } },
          select: { id: true },
        })
      : await tx.inventoryArticleAttribute.create({
          data: {
            ...ids(scope),
            articleId,
            definitionId,
            kind: normalized.kind,
            ...data,
          },
          select: { id: true },
        });
    if (!("optionIds" in normalized)) continue;
    const previous = stored?.optionIds ?? [];
    const removed = previous.filter((id) => !normalized.optionIds.includes(id));
    const added = normalized.optionIds.filter((id) => !previous.includes(id));
    const linkScope = {
      ...projectScope(scope),
      definitionId,
      valueId: saved.id,
    };
    if (removed.length)
      await tx.inventoryArticleAttributeOption.deleteMany({
        where: { ...linkScope, optionId: { in: removed } },
      });
    if (added.length)
      await tx.inventoryArticleAttributeOption.createMany({
        data: added.map((optionId) => ({
          ...linkScope,
          optionId,
          kind: normalized.kind,
        })),
      });
  }
}
