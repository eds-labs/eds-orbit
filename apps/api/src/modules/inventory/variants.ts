import type { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  localizedAttributeText,
  type AttributeChange,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { insertArticle } from "./articles.ts";
import { readAttributeDefinitions } from "./attribute-admin.ts";
import { materializeBaseUnit } from "./units.ts";
import { variantScope } from "./variant-identity.ts";
import {
  maxVariantBatch,
  type applyVariantsInput,
  type createVariantGroupInput,
  type patchVariantGroupInput,
  type previewVariantsInput,
} from "./variant-schemas.ts";

const groupSelect = {
  id: true,
  code: true,
  name: true,
  baseUnitCode: true,
  axisIds: true,
  version: true,
  active: true,
} as const;
const articleSelect = { id: true, sku: true, name: true, ean: true } as const;
type Group = Prisma.InventoryVariantGroupGetPayload<{
  select: typeof groupSelect;
}>;
type Child = Prisma.InventoryArticleGetPayload<{
  select: typeof articleSelect;
}>;
type MasterLabel = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  translations: Readonly<Record<string, { name?: string } | undefined>>;
};
type Option = Omit<MasterLabel, "translations">;
type Axis = Option & { options: Option[] };

function localLabel(
  master: MasterLabel,
  locale: string,
  fallback: string,
): Option {
  const { id, code, name, active, translations } = master;
  const labels = Object.fromEntries(
    Object.entries(translations).map(([key, text]) => [key, text?.name]),
  );
  return {
    id,
    code,
    name: localizedAttributeText(name, labels, locale, fallback),
    active,
  };
}

function groupSummary(group: Group, variantCount: number) {
  const { axisIds, ...identity } = group;
  return { ...identity, axisCount: axisIds.length, variantCount };
}

function invalidAxes(): never {
  throw new DomainError("INVENTORY_VARIANT_AXES_INVALID", 400);
}

function invalidOptions(): never {
  throw new DomainError("INVENTORY_VARIANT_OPTIONS_INVALID", 400);
}

function requireActive(group: Group) {
  if (!group.active)
    throw new DomainError("INVENTORY_VARIANT_GROUP_INACTIVE", 409);
}

function requireVersion(group: Group, version: number) {
  if (group.version !== version)
    throw new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
}

async function requireGroup(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<Group> {
  const group = await tx.inventoryVariantGroup.findFirst({
    where: { ...variantScope(scope), id },
    select: groupSelect,
  });
  if (!group) throw new DomainError("NOT_FOUND", 404);
  return group;
}

async function readAxes(
  tx: DbTx,
  scope: Scope,
  axisIds: readonly string[],
  locale?: string,
  selectable = false,
): Promise<Axis[]> {
  const [definitions, project] = await Promise.all([
    readAttributeDefinitions(tx, scope, axisIds),
    tx.project.findFirst({
      where: { workspaceId: scope.workspaceId, id: scope.projectId },
      select: { language: true },
    }),
  ]);
  const fallback = project?.language ?? "en";
  const language = locale ?? fallback;
  const byId = new Map(
    definitions.map((definition) => {
      const options = definition.options
        .filter((option) => !selectable || option.active)
        .map((option) => localLabel(option, language, fallback));
      const axis = {
        ...localLabel(definition, language, fallback),
        active:
          definition.active &&
          definition.kind === "single" &&
          definition.variantAxis,
        options,
      };
      return [axis.id, axis] as const;
    }),
  );
  return axisIds.flatMap((id) => {
    const axis = byId.get(id);
    return axis ? [axis] : [];
  });
}

export async function listVariantAxes(tx: DbTx, scope: Scope, locale?: string) {
  const definitions = await tx.inventoryAttributeDefinition.findMany({
    where: {
      ...variantScope(scope),
      kind: "single",
      variantAxis: true,
      active: true,
    },
    select: { id: true },
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }, { id: "asc" }],
  });
  return {
    axes: await readAxes(
      tx,
      scope,
      definitions.map(({ id }) => id),
      locale,
      true,
    ),
  };
}

export async function listVariantGroups(tx: DbTx, scope: Scope) {
  const where = variantScope(scope);
  const [groups, counts] = await Promise.all([
    tx.inventoryVariantGroup.findMany({
      where,
      select: groupSelect,
      orderBy: [{ code: "asc" }, { id: "asc" }],
    }),
    tx.inventoryVariant.groupBy({
      by: ["groupId"],
      where,
      _count: { articleId: true },
    }),
  ]);
  const countsById = new Map(
    counts.map((row) => [row.groupId, row._count.articleId]),
  );
  return {
    groups: groups.map((group) =>
      groupSummary(group, countsById.get(group.id) ?? 0),
    ),
  };
}

function combinationKey(optionIds: string[]) {
  return optionIds.join(":");
}

function combinationLabel(axes: Axis[], optionIds: string[]) {
  return axes
    .map(
      (axis, index) =>
        axis.options.find(({ id }) => id === optionIds[index])?.name,
    )
    .filter((name) => name !== undefined)
    .join(" / ");
}

function childView(article: Child, optionIds: string[], axes: Axis[]) {
  const { id: articleId, ...identity } = article;
  return {
    articleId,
    ...identity,
    optionIds,
    label: combinationLabel(axes, optionIds),
  };
}

export async function variantGroupDetails(
  tx: DbTx,
  scope: Scope,
  id: string,
  locale?: string,
) {
  const group = await requireGroup(tx, scope, id);
  const where = variantScope(scope);
  const [axes, memberships] = await Promise.all([
    readAxes(tx, scope, group.axisIds, locale),
    tx.inventoryVariant.findMany({
      where: { ...where, groupId: id },
      select: { articleId: true, optionIds: true },
    }),
  ]);
  const optionsById = new Map(
    memberships.map(({ articleId, optionIds }) => [articleId, optionIds]),
  );
  const articles = await tx.inventoryArticle.findMany({
    where: { ...where, id: { in: [...optionsById.keys()] } },
    select: articleSelect,
    orderBy: [{ sku: "asc" }, { id: "asc" }],
  });
  return {
    group: groupSummary(group, memberships.length),
    axes,
    variants: articles.map((article) =>
      childView(article, optionsById.get(article.id)!, axes),
    ),
  };
}

export async function articleVariant(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  locale?: string,
) {
  const where = variantScope(scope);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...where, id: articleId },
    select: articleSelect,
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const variant = await tx.inventoryVariant.findFirst({
    where: { ...where, articleId },
  });
  if (!variant) return { variant: null };
  const group = await requireGroup(tx, scope, variant.groupId);
  const [axes, count] = await Promise.all([
    readAxes(tx, scope, group.axisIds, locale),
    tx.inventoryVariant.count({ where: { ...where, groupId: group.id } }),
  ]);
  return {
    variant: {
      group: groupSummary(group, count),
      child: childView(article, variant.optionIds, axes),
    },
  };
}

export async function createVariantGroup(
  tx: DbTx,
  scope: Scope,
  input: z.output<typeof createVariantGroupInput>,
  locale?: string,
) {
  const { axisIds: requested, ...data } = input;
  const axisIds = [...new Set(requested)].sort();
  if (axisIds.length !== requested.length) return invalidAxes();
  const where = variantScope(scope);
  const definitions = await tx.inventoryAttributeDefinition.count({
    where: {
      ...where,
      id: { in: axisIds },
      active: true,
      kind: "single",
      variantAxis: true,
    },
  });
  if (definitions !== axisIds.length) return invalidAxes();
  if (
    await tx.inventoryVariantGroup.count({
      where: { ...where, code: data.code },
    })
  )
    throw new DomainError("INVENTORY_VARIANT_GROUP_CODE_CONFLICT", 409);
  await materializeBaseUnit(tx, scope, data.baseUnitCode);
  const { id } = await tx.inventoryVariantGroup.create({
    data: { ...ids(scope), ...data, axisIds },
    select: { id: true },
  });
  await audit(tx, scope, "inventory.variant-group.created", id);
  return variantGroupDetails(tx, scope, id, locale);
}

export async function patchVariantGroup(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof patchVariantGroupInput>,
  locale?: string,
) {
  const group = await requireGroup(tx, scope, id);
  const { version, ...changes } = input;
  requireVersion(group, version);
  const { count } = await tx.inventoryVariantGroup.updateMany({
    where: { ...variantScope(scope), id, version },
    data: { ...changes, updatedAt: new Date(), version: { increment: 1 } },
  });
  if (!count) throw new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
  await audit(tx, scope, "inventory.variant-group.updated", id);
  return variantGroupDetails(tx, scope, id, locale);
}

function checkedAxes(group: Group, axes: Axis[]) {
  if (axes.length !== group.axisIds.length || axes.some((axis) => !axis.active))
    invalidAxes();
}

function selectedCombination(
  axes: Axis[],
  optionIds: string[],
): AttributeChange[] {
  if (
    axes.length !== optionIds.length ||
    axes.some(
      (axis, index) =>
        !axis.options.some(
          (option) => option.active && option.id === optionIds[index],
        ),
    )
  )
    invalidOptions();
  return axes.map(({ id: definitionId }, index) => ({
    definitionId,
    value: { kind: "single", optionIds: [optionIds[index]!] },
  }));
}

export async function previewVariants(
  tx: DbTx,
  scope: Scope,
  id: string,
  { selections }: z.output<typeof previewVariantsInput>,
  locale?: string,
) {
  const group = await requireGroup(tx, scope, id);
  requireActive(group);
  const axes = await readAxes(tx, scope, group.axisIds, locale);
  checkedAxes(group, axes);
  const selected = new Map(
    selections.map(({ definitionId, optionIds }) => [definitionId, optionIds]),
  );
  if (selected.size !== selections.length || selected.size !== axes.length)
    return invalidAxes();
  let result: string[][] = [[]];
  for (const axis of axes) {
    const optionIds = selected.get(axis.id);
    if (!optionIds) return invalidAxes();
    const allowed = new Set(
      axis.options.filter((option) => option.active).map(({ id }) => id),
    );
    if (
      new Set(optionIds).size !== optionIds.length ||
      optionIds.some((id) => !allowed.has(id))
    )
      return invalidOptions();
    if (result.length * optionIds.length > maxVariantBatch)
      throw new DomainError("INVENTORY_VARIANT_LIMIT", 400);
    result = result.flatMap((prefix) =>
      [...optionIds].sort().map((option) => [...prefix, option]),
    );
  }
  const existing = await tx.inventoryVariant.findMany({
    where: {
      ...variantScope(scope),
      groupId: id,
      OR: result.map((optionIds) => ({ optionIds: { equals: optionIds } })),
    },
    select: { articleId: true, optionIds: true },
  });
  const byKey = new Map(
    existing.map(({ optionIds, articleId }) => [
      combinationKey(optionIds),
      articleId,
    ]),
  );
  return {
    version: group.version,
    candidates: result.map((optionIds) => {
      const key = combinationKey(optionIds);
      return {
        key,
        optionIds,
        label: combinationLabel(axes, optionIds),
        existingArticleId: byKey.get(key) ?? null,
      };
    }),
  };
}

export async function applyVariants(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof applyVariantsInput>,
  locale?: string,
) {
  // The scoped transaction already holds the project's inventory identity lock.
  const group = await requireGroup(tx, scope, id);
  requireVersion(group, input.version);
  requireActive(group);
  const where = variantScope(scope);
  if (
    new Set(input.variants.map(({ optionIds }) => combinationKey(optionIds)))
      .size !== input.variants.length
  )
    throw new DomainError("INVENTORY_VARIANT_COMBINATION_CONFLICT", 409);
  const axes = await readAxes(tx, scope, group.axisIds, locale);
  const existing = await tx.inventoryVariant.findMany({
    where: {
      ...where,
      groupId: id,
      OR: input.variants.map(({ optionIds }) => ({
        optionIds: { equals: optionIds },
      })),
    },
    select: { articleId: true, optionIds: true },
  });
  const byKey = new Map(
    existing.map(({ optionIds, articleId }) => [
      combinationKey(optionIds),
      articleId,
    ]),
  );
  const existingArticles = await tx.inventoryArticle.findMany({
    where: { ...where, id: { in: [...byKey.values()] } },
    select: articleSelect,
  });
  const byId = new Map(
    existingArticles.map((article) => [article.id, article]),
  );
  const requests = input.variants.map((variant) => {
    const existingId = byKey.get(combinationKey(variant.optionIds));
    const article = existingId === undefined ? undefined : byId.get(existingId);
    if (article) {
      if (
        article.sku !== variant.sku ||
        (variant.ean !== undefined && article.ean !== variant.ean)
      )
        throw new DomainError("INVENTORY_VARIANT_COMBINATION_CONFLICT", 409);
      return { variant, article, attributes: null };
    }
    checkedAxes(group, axes);
    return {
      variant,
      article: null,
      attributes: selectedCombination(axes, variant.optionIds),
    };
  });
  const variants = [];
  for (const { variant, article, attributes } of requests) {
    const { optionIds, sku, ean } = variant;
    if (article) {
      variants.push({
        articleId: article.id,
        sku: article.sku,
        optionIds,
        created: false,
      });
      continue;
    }
    const label = combinationLabel(axes, optionIds);
    const name =
      variant.name ??
      (group.name + " – " + label)
        .slice(0, 500)
        .replace(/[\uD800-\uDBFF]$/, "");
    const saved = await insertArticle(tx, scope, {
      sku,
      name,
      ean,
      baseUnitCode: group.baseUnitCode,
      activate: input.activate,
      attributes: attributes!,
    });
    await tx.inventoryVariant.create({
      data: { ...where, groupId: group.id, articleId: saved.id, optionIds },
    });
    await audit(tx, scope, "inventory.variant.created", saved.id, {
      groupId: group.id,
    });
    variants.push({
      articleId: saved.id,
      sku: saved.sku,
      optionIds,
      created: true,
    });
  }
  return { variants };
}
