import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  attributeChangeSchema,
  attributeValueSchema,
  hasAttributeValue,
  validateAttributeValue,
  type AttributeChange,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { canonical, DomainError } from "../../shared.ts";
import {
  definitionAttributeRules,
  readAttributeDefinitions,
} from "./attribute-admin.ts";
import {
  attributeDefinitionView,
  attributeGroupView,
} from "./attribute-admin-schemas.ts";
import { planCategoryAssignments } from "./article-categories.ts";
import { lockedArticleVariantAxes } from "./variant-identity.ts";
import {
  findCategoryAttributeRules,
  suggestAttributeValue,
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
export const articleAttributeChanges = z
  .array(attributeChangeSchema)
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
  items: z.array(
    z.strictObject({
      definition: attributeDefinitionView,
      group: attributeGroupView,
      value: attributeValueSchema.nullable(),
      valueVersion: z.int().positive().nullable(),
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
type Definition = z.output<typeof attributeDefinitionView>;
type Stored = Prisma.InventoryArticleAttributeGetPayload<Record<never, never>>;
type StoredValue = {
  row: Stored;
  value: AttributeValue | null;
  optionIds: string[];
};

const projectScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function unwrapValue(row: Stored, optionIds: string[]): AttributeValue | null {
  const base = { kind: row.kind };
  let candidate: unknown;
  switch (row.kind) {
    case "text":
    case "multiline":
      candidate = {
        ...base,
        text: row.textValue,
        translations: row.translations,
      };
      break;
    case "boolean":
      candidate = { ...base, boolean: row.booleanValue };
      break;
    case "single":
    case "multi":
      candidate = { ...base, optionIds };
      break;
    case "measurement":
      candidate = {
        ...base,
        number: row.numericValue?.toFixed(),
        unitCode: row.unitCode,
      };
      break;
    default:
      candidate = { ...base, number: row.numericValue?.toFixed() };
  }
  return attributeValueSchema.safeParse(candidate).data ?? null;
}

async function storedValues(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  definitionIds?: string[],
) {
  const where = {
    ...projectScope(scope),
    articleId,
    ...(definitionIds ? { definitionId: { in: definitionIds } } : {}),
  };
  const rows = await tx.inventoryArticleAttribute.findMany({ where });
  if (!rows.length) return new Map<string, StoredValue>();
  const links = await tx.inventoryArticleAttributeOption.findMany({
    where: {
      ...projectScope(scope),
      valueId: { in: rows.map(({ id }) => id) },
    },
    select: { valueId: true, optionId: true },
    orderBy: { optionId: "asc" },
  });
  const selected = new Map<string, string[]>();
  for (const link of links) {
    const list = selected.get(link.valueId) ?? [];
    list.push(link.optionId);
    selected.set(link.valueId, list);
  }
  return new Map(
    rows.map((row) => {
      const optionIds = selected.get(row.id) ?? [];
      return [
        row.definitionId,
        { row, optionIds, value: unwrapValue(row, optionIds) },
      ];
    }),
  );
}

function valueIssue(
  definition: Definition,
  stored: StoredValue | undefined,
  required: boolean,
  invalidDefault: boolean,
): NonNullable<ArticleAttributeView["items"][number]["issue"]> | null {
  if (!definition.active) return "archived-definition";
  if (stored) {
    if (
      !stored.value ||
      validateAttributeValue(
        stored.value,
        definitionAttributeRules(definition),
        stored.optionIds,
      ).issue !== null
    )
      return "invalid-value";
    if (
      definition.options.some(
        (option) => !option.active && stored.optionIds.includes(option.id),
      )
    )
      return "archived-option";
  } else if (invalidDefault) return "invalid-value";
  return required && !hasAttributeValue(stored?.value ?? null)
    ? "missing-required"
    : null;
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
  const [values, sources, project] = await Promise.all([
    storedValues(tx, scope, articleId),
    findCategoryAttributeRules(tx, scope, categoryIds),
    tx.project.findFirst({
      where: { id: scope.projectId, workspaceId: scope.workspaceId },
      select: { language: true },
    }),
  ]);
  const rules = new Map<string, CategoryAttributeSource[]>();
  for (const source of sources) {
    const current = rules.get(source.definitionId) ?? [];
    current.push(source);
    rules.set(source.definitionId, current);
  }
  const definitionIds = [...new Set([...values.keys(), ...rules.keys()])];
  if (!definitionIds.length)
    return {
      defaultLocale: project?.language ?? "en",
      items: [],
      quality: "complete",
    };

  const [definitions, lockedAxes] = await Promise.all([
    readAttributeDefinitions(tx, scope, definitionIds),
    lockedArticleVariantAxes(tx, scope, articleId),
  ]);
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
      const required = currentRules.some((rule) => rule.required);
      const { conflict, invalid, suggested } = suggestAttributeValue(
        definition.defaultValue,
        definitionAttributeRules(definition),
        currentRules,
        primaryCategoryId,
      );
      return {
        definition,
        group: groupsById.get(definition.groupId)!,
        value: stored?.value ?? null,
        valueVersion: stored?.row.version ?? null,
        identityLocked: lockedAxes.has(definition.id),
        suggested: stored || !definition.active ? null : suggested,
        required,
        conflict,
        sources: sourceSummary(currentRules),
        issue: valueIssue(definition, stored, required, invalid),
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
  return { defaultLocale: project?.language ?? "en", items, quality };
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
  const assigned = await tx.inventoryArticleCategory.findMany({
    where: { ...projectScope(scope), articleId },
    select: { categoryId: true, isPrimary: true },
  });
  const preview = await planCategoryAssignments(tx, scope, articleId, query);
  return effectiveArticleAttributes(
    tx,
    scope,
    articleId,
    query.categoryIds ?? assigned.map(({ categoryId }) => categoryId),
    preview
      ? preview.primaryCategoryId
      : (assigned.find(({ isPrimary }) => isPrimary)?.categoryId ?? null),
  );
}

export async function requireEditableArticleAttributes(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  changes: AttributeChange[],
) {
  if (!changes.length) return;
  const lockedAxes = await lockedArticleVariantAxes(tx, scope, articleId);
  if (changes.some(({ definitionId }) => lockedAxes.has(definitionId)))
    throw new DomainError("INVENTORY_VARIANT_AXIS_LOCKED", 409);
}

export async function applyArticleAttributeChanges(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  changes: readonly AttributeChange[],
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
  for (const { definitionId, value } of changes) {
    const definition = definitionsById.get(definitionId);
    if (!definition) throw new DomainError("NOT_FOUND", 404);
    const stored = existing.get(definitionId);
    const where = { ...projectScope(scope), articleId, definitionId };
    if (value === null) {
      if (stored) await tx.inventoryArticleAttribute.deleteMany({ where });
      continue;
    }
    if (stored?.value && canonical(stored.value) === canonical(value)) continue;
    if (!definition.active)
      throw new DomainError("ATTRIBUTE_DEFINITION_INACTIVE", 409);
    const checked = validateAttributeValue(
      value,
      definitionAttributeRules(definition),
      stored?.optionIds,
    );
    if (checked.issue)
      throw new DomainError(
        checked.issue === "inactive-option"
          ? "ATTRIBUTE_OPTION_INACTIVE"
          : "ATTRIBUTE_VALUE_INVALID",
        400,
      );
    const normalized = checked.value;
    const data = {
      textValue: "text" in normalized ? normalized.text : null,
      booleanValue: "boolean" in normalized ? normalized.boolean : null,
      numericValue: "number" in normalized ? normalized.number : null,
      unitCode: "unitCode" in normalized ? normalized.unitCode : null,
      translations: "text" in normalized ? (normalized.translations ?? {}) : {},
    };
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
