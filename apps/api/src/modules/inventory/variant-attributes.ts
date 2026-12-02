import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  attributeChangeSchema,
  attributeValueSchema,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { audit, canonical, DomainError } from "../../shared.ts";
import { readAttributeDefinitions } from "./attribute-admin.ts";
import {
  attributeDefinitionView,
  attributeGroupView,
} from "./attribute-admin-schemas.ts";
import {
  actualAttributeIssue,
  articleAttributeRecords,
  attributeScope,
  attributeValueData,
  checkedAttributeValue,
  groupAttributeRecords,
} from "./attribute-records.ts";
import {
  findCategoryAttributeRules,
  type CategoryAttributeSource,
} from "./attribute-resolution.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";
import {
  attributeState,
  fixedAttributeValue,
} from "./variant-attribute-resolution.ts";
import { groupEffectiveCategories } from "./variant-effective.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive();
const issue = z.enum([
  "missing-required",
  "archived-definition",
  "archived-option",
  "invalid-value",
  "category-conflict",
]);
const impactIssue = z.strictObject({
  articleId: uuid,
  sku: z.string(),
  definitionId: uuid,
  active: z.boolean(),
  issue,
});
const impactView = z.strictObject({
  affectedVariants: z.int().nonnegative(),
  overrideCount: z.int().nonnegative(),
  explicitEmptyCount: z.int().nonnegative(),
  newlyMissingRequired: z.int().nonnegative(),
  newlyInvalid: z.int().nonnegative(),
  blocked: z.boolean(),
  issues: z.array(impactIssue),
});
const groupView = z.strictObject({
  groupId: uuid,
  version,
  active: z.boolean(),
  defaultLocale: z.string(),
  items: z.array(
    z.strictObject({
      definition: attributeDefinitionView,
      group: attributeGroupView,
      value: attributeValueSchema.nullable(),
      valueVersion: version,
      issue: issue.nullable(),
    }),
  ),
});
const inputSchema = z.strictObject({
  version,
  attributes: z
    .array(attributeChangeSchema)
    .min(1)
    .max(200)
    .refine(
      (changes) =>
        new Set(changes.map(({ definitionId }) => definitionId)).size ===
        changes.length,
      "An attribute can appear once",
    ),
});
type Input = z.output<typeof inputSchema>;
type Defaults = Map<string, { value: AttributeValue | null; version: number }>;
type Classification = {
  categoryIds: string[];
  primaryCategoryId: string | null;
};
type AttributeStates = Map<string, ReturnType<typeof attributeState>>;
type Quality = Map<
  string,
  { sku: string; active: boolean; states: AttributeStates }
>;

async function getGroup(tx: DbTx, scope: Scope, id: string) {
  const group = await tx.inventoryVariantGroup.findFirst({
    where: { ...attributeScope(scope), id },
    select: { axisIds: true, active: true, version: true },
  });
  if (!group) throw new DomainError("NOT_FOUND", 404);
  return group;
}
const changedVersion = () =>
  new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
const defaultRecords = (
  stored: Awaited<ReturnType<typeof groupAttributeRecords>>,
): Defaults =>
  new Map(
    [...stored].map(([id, record]) => [
      id,
      { value: record.value, version: record.row.version },
    ]),
  );

// Read one bounded set of members, own values, category paths and definitions
// for the whole group. Callers may pass projected category membership.
async function qualityContext(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  defaultIds: Iterable<string>,
  classifications?: ReadonlyMap<string, Classification>,
) {
  const where = attributeScope(scope);
  const [group, memberships, categoryByArticle] = await Promise.all([
    getGroup(tx, scope, groupId),
    tx.inventoryVariant.findMany({
      where: { ...where, groupId },
      select: { articleId: true, optionIds: true },
    }),
    classifications ?? groupEffectiveCategories(tx, scope, groupId),
  ]);
  if (!memberships.length) return (_defaults: Defaults): Quality => new Map();
  const articleIds = memberships.map(({ articleId }) => articleId);
  const categoryIds = [
    ...new Set(
      [...categoryByArticle.values()].flatMap(({ categoryIds }) => categoryIds),
    ),
  ];
  const [articles, own, suppressed, categoryRules] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...where, id: { in: articleIds } },
      select: { id: true, sku: true, lifecycle: true },
      orderBy: { sku: "asc" },
    }),
    articleAttributeRecords(tx, scope, articleIds),
    tx.inventoryVariantAttributeEmpty.findMany({
      where: { ...where, articleId: { in: articleIds } },
      select: { articleId: true, definitionId: true },
    }),
    findCategoryAttributeRules(tx, scope, categoryIds),
  ]);
  const definitionIds = [
    ...new Set([
      ...defaultIds,
      ...group.axisIds,
      ...own.map(({ row }) => row.definitionId),
      ...suppressed.map(({ definitionId }) => definitionId),
      ...categoryRules.map(({ definitionId }) => definitionId),
    ]),
  ];
  const definitions = new Map(
    (await readAttributeDefinitions(tx, scope, definitionIds)).map((def) => [
      def.id,
      def,
    ]),
  );
  const combinations = new Map(
    memberships.map(({ articleId, optionIds }) => [articleId, optionIds]),
  );
  const ownByArticle = new Map<string, Defaults>();
  for (const { row, value } of own) {
    const values = ownByArticle.get(row.articleId) ?? new Map();
    values.set(row.definitionId, { value, version: row.version });
    ownByArticle.set(row.articleId, values);
  }
  const emptyByArticle = new Map<string, Set<string>>();
  for (const { articleId, definitionId } of suppressed) {
    const values = emptyByArticle.get(articleId) ?? new Set<string>();
    values.add(definitionId);
    emptyByArticle.set(articleId, values);
  }
  const rulesByCategory = new Map<string, CategoryAttributeSource[]>();
  for (const rule of categoryRules) {
    const rules = rulesByCategory.get(rule.assignedCategoryId) ?? [];
    rules.push(rule);
    rulesByCategory.set(rule.assignedCategoryId, rules);
  }
  return (defaults: Defaults): Quality => {
    const result: Quality = new Map();
    for (const article of articles) {
      const states: AttributeStates = new Map();
      const own = ownByArticle.get(article.id);
      const empty = emptyByArticle.get(article.id);
      const categories = categoryByArticle.get(article.id);
      const rules = new Map<string, CategoryAttributeSource[]>();
      for (const id of categories?.categoryIds ?? []) {
        for (const rule of rulesByCategory.get(id) ?? []) {
          const matching = rules.get(rule.definitionId) ?? [];
          matching.push(rule);
          rules.set(rule.definitionId, matching);
        }
      }
      const relevant = new Set([
        ...group.axisIds,
        ...defaults.keys(),
        ...(own?.keys() ?? []),
        ...(empty ?? []),
        ...rules.keys(),
      ]);
      for (const id of relevant) {
        const definition = definitions.get(id);
        if (!definition) continue;
        states.set(
          id,
          attributeState({
            definition,
            categoryRules: rules.get(id) ?? [],
            primaryCategoryId: categories?.primaryCategoryId ?? null,
            variant: true,
            fixed: fixedAttributeValue(
              group.axisIds,
              combinations.get(article.id) ?? [],
              id,
            ),
            own: own?.get(id),
            empty: empty?.has(id),
            inherited: defaults.get(id),
          }),
        );
      }
      result.set(article.id, {
        sku: article.sku,
        active: article.lifecycle === "active",
        states,
      });
    }
    return result;
  };
}

export async function groupAttributeQuality(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  classifications?: ReadonlyMap<string, Classification>,
) {
  const defaults = defaultRecords(
    await groupAttributeRecords(tx, scope, groupId),
  );
  return (
    await qualityContext(tx, scope, groupId, defaults.keys(), classifications)
  )(defaults);
}

function stateIssue(state: ReturnType<typeof attributeState> | undefined) {
  return state?.conflict
    ? ("category-conflict" as const)
    : (state?.issue ?? null);
}

export function compareGroupAttributeQuality(
  before: Quality,
  after: Quality,
  changed?: ReadonlySet<string>,
) {
  const issues: z.output<typeof impactIssue>[] = [];
  let overrideCount = 0;
  let explicitEmptyCount = 0;
  let affectedVariants = 0;
  for (const [articleId, { sku, active, states }] of after) {
    const previous = before.get(articleId)?.states;
    const ids = new Set([...states.keys(), ...(previous?.keys() ?? [])]);
    let affected = false;
    for (const definitionId of ids) {
      if (changed && !changed.has(definitionId)) continue;
      const old = previous?.get(definitionId);
      const current = states.get(definitionId);
      if (current?.origin === "own") overrideCount++;
      if (current?.origin === "empty") explicitEmptyCount++;
      const fingerprint = (state: typeof current) =>
        state && {
          origin: state.origin,
          value: state.value,
          required: state.required,
          suggestion: state.suggested,
          issue: stateIssue(state),
        };
      if (canonical(fingerprint(old)) !== canonical(fingerprint(current)))
        affected = true;
      const next = stateIssue(current);
      if (next && next !== stateIssue(old))
        issues.push({ articleId, sku, definitionId, active, issue: next });
    }
    if (affected) affectedVariants++;
  }
  const newlyMissingRequired = issues.filter(
    ({ issue }) => issue === "missing-required",
  ).length;
  return {
    affectedVariants,
    overrideCount,
    explicitEmptyCount,
    newlyMissingRequired,
    newlyInvalid: issues.length - newlyMissingRequired,
    blocked: issues.some(({ active }) => active),
    issues,
  };
}

export function assertNoNewActiveAttributeIssues(
  before: Quality,
  after: Quality,
) {
  if (compareGroupAttributeQuality(before, after).blocked)
    throw new DomainError("INVENTORY_VARIANT_ACTIVE_ATTRIBUTE_IMPACT", 409);
}

async function readGroupAttributes(tx: DbTx, scope: Scope, groupId: string) {
  const where = attributeScope(scope);
  const [group, values, project] = await Promise.all([
    getGroup(tx, scope, groupId),
    groupAttributeRecords(tx, scope, groupId),
    tx.project.findFirst({
      where: { workspaceId: scope.workspaceId, id: scope.projectId },
      select: { language: true },
    }),
  ]);
  const definitions = await readAttributeDefinitions(tx, scope, [
    ...values.keys(),
  ]);
  const groups = await tx.inventoryAttributeGroup.findMany({
    where: { ...where, id: { in: definitions.map(({ groupId }) => groupId) } },
  });
  const groupsById = new Map(
    groups.map(
      ({
        createdAt,
        updatedAt,
        workspaceId: _workspaceId,
        projectId: _projectId,
        ...entry
      }) => [
        entry.id,
        attributeGroupView.parse({
          ...entry,
          createdAt: createdAt.toISOString(),
          updatedAt: updatedAt.toISOString(),
        }),
      ],
    ),
  );
  return {
    groupId,
    version: group.version,
    active: group.active,
    defaultLocale: project?.language ?? "en",
    items: definitions.map((definition) => {
      const stored = values.get(definition.id)!;
      return {
        definition,
        group: groupsById.get(definition.groupId)!,
        value: stored.value,
        valueVersion: stored.row.version,
        issue: actualAttributeIssue(definition, stored.value, true, false),
      };
    }),
  };
}

async function planGroupAttributes(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  input: Input,
) {
  const [group, records, definitions] = await Promise.all([
    getGroup(tx, scope, groupId),
    groupAttributeRecords(tx, scope, groupId),
    readAttributeDefinitions(
      tx,
      scope,
      input.attributes.map(({ definitionId }) => definitionId),
    ),
  ]);
  if (!group.active)
    throw new DomainError("INVENTORY_VARIANT_GROUP_ARCHIVED", 409);
  if (group.version !== input.version) throw changedVersion();
  const before = defaultRecords(records);
  const after = new Map(before);
  const changes = new Map<string, AttributeValue | null>();
  const definitionsById = new Map(definitions.map((def) => [def.id, def]));
  for (const { definitionId, value } of input.attributes) {
    if (group.axisIds.includes(definitionId))
      throw new DomainError("INVENTORY_VARIANT_AXIS_LOCKED", 409);
    const def = definitionsById.get(definitionId);
    if (!def) throw new DomainError("NOT_FOUND", 404);
    const stored = records.get(definitionId);
    if (value === null) {
      if (!stored) continue;
      changes.set(definitionId, null);
      after.delete(definitionId);
      continue;
    }
    const normalized = checkedAttributeValue(value, def, stored?.optionIds);
    if (stored?.value && canonical(stored.value) === canonical(normalized))
      continue;
    changes.set(definitionId, normalized);
    after.set(definitionId, {
      value: normalized,
      version: (stored?.row.version ?? 0) + 1,
    });
  }
  const quality = await qualityContext(
    tx,
    scope,
    groupId,
    new Set([...before.keys(), ...after.keys()]),
  );
  const impact = compareGroupAttributeQuality(
    quality(before),
    quality(after),
    new Set(changes.keys()),
  );
  return { records, changes, impact };
}

async function patchGroupAttributes(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  input: Input,
) {
  const { records, changes, impact } = await planGroupAttributes(
    tx,
    scope,
    groupId,
    input,
  );
  if (impact.blocked)
    throw new DomainError("INVENTORY_VARIANT_ACTIVE_ATTRIBUTE_IMPACT", 409);
  if (!changes.size) return readGroupAttributes(tx, scope, groupId);
  const where = attributeScope(scope);
  const { count } = await tx.inventoryVariantGroup.updateMany({
    where: { ...where, id: groupId, version: input.version },
    data: { version: { increment: 1 }, updatedAt: new Date() },
  });
  if (!count) throw changedVersion();
  for (const [definitionId, value] of changes) {
    const original = records.get(definitionId);
    if (!value) {
      await tx.inventoryVariantGroupAttribute.deleteMany({
        where: { ...where, groupId, definitionId },
      });
      continue;
    }
    const fields = attributeValueData(value);
    const { id } = original
      ? await tx.inventoryVariantGroupAttribute.update({
          where: { id: original.row.id },
          data: { ...fields, version: { increment: 1 }, updatedAt: new Date() },
          select: { id: true },
        })
      : await tx.inventoryVariantGroupAttribute.create({
          data: {
            ...ids(scope),
            groupId,
            definitionId,
            kind: value.kind,
            ...fields,
          },
          select: { id: true },
        });
    if ("optionIds" in value) {
      const previous = original?.optionIds ?? [];
      const links = { ...where, definitionId, valueId: id };
      const removed = previous.filter((id) => !value.optionIds.includes(id));
      const added = value.optionIds.filter((id) => !previous.includes(id));
      if (removed.length)
        await tx.inventoryVariantGroupAttributeOption.deleteMany({
          where: { ...links, optionId: { in: removed } },
        });
      if (added.length)
        await tx.inventoryVariantGroupAttributeOption.createMany({
          data: added.map((optionId) => ({
            ...links,
            optionId,
            kind: value.kind,
          })),
        });
    }
  }
  await audit(
    tx,
    scope,
    "inventory.variant-group.attributes_updated",
    groupId,
    {
      definitionIds: [...changes.keys()],
      affectedVariants: impact.affectedVariants,
    },
  );
  return readGroupAttributes(tx, scope, groupId);
}

export function registerVariantAttributeRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const path = `${base}/variant-groups/:id/attributes`;
  app.get(path, contract(groupView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      readGroupAttributes(tx, scope, uuid.parse(id)),
    ),
  );
  app.post(
    `${path}/impact`,
    contract(impactView, { body: inputSchema }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return (
          await planGroupAttributes(
            tx,
            scope,
            uuid.parse(id),
            inputSchema.parse(req.body),
          )
        ).impact;
      }),
  );
  app.patch(path, contract(groupView, { body: inputSchema }), (req) =>
    inModule(auth, req, WRITE, async (tx, scope, { id }) => {
      await requireInventoryAccess(tx, scope, true);
      return patchGroupAttributes(
        tx,
        scope,
        uuid.parse(id),
        inputSchema.parse(req.body),
      );
    }),
  );
}
