import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareAttributeNumbers,
  technicalUnit,
  validateAttributeValue,
  type AttributeValidationRules,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  attributeGroupView,
  attributeOptionView,
  type AttributeDefinitionCreate,
  type AttributeDefinitionPatch,
  type AttributeDefinitionQuery,
  type AttributeDefinitionView,
  type AttributeGroupCreate,
  type AttributeGroupPatch,
  type AttributeOptionCreate,
  type AttributeOptionPatch,
  type AttributeOptionView,
} from "./attribute-admin-schemas.ts";
import { listDirectoryPage } from "./directory.ts";

export const attributeScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const masterFields = {
  id: true,
  code: true,
  name: true,
  description: true,
  translations: true,
  active: true,
  sortOrder: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const;
const optionFields = {
  ...masterFields,
  definitionId: true,
  color: true,
} as const;

function masterView<Row extends { createdAt: Date; updatedAt: Date }>(
  row: Row,
) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const definitionSorts = {
  code: Prisma.sql`"code"`,
  name: Prisma.sql`lower("name")`,
  group: Prisma.sql`lower("groupName")`,
  kind: Prisma.sql`"kind"`,
  unitCode: Prisma.sql`"unitCode"`,
  categoryCount: Prisma.sql`"categoryCount"`,
  articleCount: Prisma.sql`"articleCount"`,
  filterable: Prisma.sql`"filterable"`,
  active: Prisma.sql`"active"`,
  sortOrder: Prisma.sql`"sortOrder"`,
} satisfies Record<AttributeDefinitionQuery["sort"], Prisma.Sql>;

type DefinitionFilters = Pick<
  AttributeDefinitionQuery,
  "q" | "kind" | "groupId" | "status" | "filterable"
>;
type DefinitionRow = Omit<AttributeDefinitionView, "options">;
type DefinitionRecord = Omit<DefinitionRow, "createdAt" | "updatedAt"> & {
  createdAt: Date;
  updatedAt: Date;
};
const allDefinitions: DefinitionFilters = { q: "", status: "all" };

function definitionRows(
  { workspaceId, projectId }: Scope,
  { q, status, kind, groupId, filterable }: DefinitionFilters,
  ids?: readonly string[],
) {
  return Prisma.sql`
    SELECT d.id, d.code, d.name, d.description, d.translations, d.active, d."sortOrder",
      d.version, d."createdAt", d."updatedAt", d."groupId", g.name AS "groupName",
      d.kind, d."unitCode", d.translatable, d.filterable, d."variantAxis",
      trim_scale(d."minNumeric")::text AS "minNumeric", trim_scale(d."maxNumeric")::text AS "maxNumeric",
      d.precision, d."maxLength", d."minOptions", d."maxOptions", d."defaultValue",
      (SELECT count(*)::int FROM "InventoryCategoryAttribute" cfg
       WHERE cfg."workspaceId" = d."workspaceId" AND cfg."projectId" = d."projectId"
         AND cfg."definitionId" = d.id) AS "categoryCount",
      (SELECT count(*)::int FROM "InventoryArticleAttribute" v
       WHERE v."workspaceId" = d."workspaceId" AND v."projectId" = d."projectId"
         AND v."definitionId" = d.id) AS "articleCount"
    FROM "InventoryAttributeDefinition" d
    JOIN "InventoryAttributeGroup" g ON (g."workspaceId", g."projectId", g.id) =
      (d."workspaceId", d."projectId", d."groupId")
    WHERE d."workspaceId" = ${workspaceId}::uuid AND d."projectId" = ${projectId}::uuid
      ${ids ? Prisma.sql`AND d.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty}
      ${status === "all" ? Prisma.empty : Prisma.sql`AND d.active = ${status === "active"}`}
      ${kind ? Prisma.sql`AND d.kind = ${kind}` : Prisma.empty}
      ${groupId ? Prisma.sql`AND d."groupId" = ${groupId}::uuid` : Prisma.empty}
      ${filterable ? Prisma.sql`AND d.filterable = ${filterable === "true"}` : Prisma.empty}
      ${
        q
          ? Prisma.sql`AND (
        strpos(lower(d.code), lower(${q})) > 0 OR strpos(lower(d.name), lower(${q})) > 0
        OR strpos(lower(d.description), lower(${q})) > 0
        OR EXISTS (
          SELECT 1 FROM jsonb_each(d.translations) translated
          WHERE strpos(lower(translated.value->>'name'), lower(${q})) > 0
            OR strpos(lower(translated.value->>'description'), lower(${q})) > 0
        )
      )`
          : Prisma.empty
      }
  `;
}

async function withDefinitionOptions(
  tx: DbTx,
  scope: Scope,
  rows: DefinitionRow[],
) {
  if (!rows.length) return [];
  const options = await tx.inventoryAttributeOption.findMany({
    where: {
      ...attributeScope(scope),
      definitionId: { in: rows.map(({ id }) => id) },
    },
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    select: optionFields,
  });
  const grouped = new Map<string, AttributeOptionView[]>();
  for (const option of options) {
    const items = grouped.get(option.definitionId) ?? [];
    items.push(attributeOptionView.parse(masterView(option)));
    grouped.set(option.definitionId, items);
  }
  return rows.map((row) => ({ ...row, options: grouped.get(row.id) ?? [] }));
}

export async function listAttributeDefinitions(
  tx: DbTx,
  scope: Scope,
  query: AttributeDefinitionQuery,
) {
  const page = await listDirectoryPage<DefinitionRow>(
    tx,
    definitionRows(scope, query),
    definitionSorts[query.sort],
    query,
  );
  return { ...page, items: await withDefinitionOptions(tx, scope, page.items) };
}

export async function readAttributeDefinitions(
  tx: DbTx,
  scope: Scope,
  definitionIds: readonly string[],
) {
  if (!definitionIds.length) return [];
  const rows = await tx.$queryRaw<DefinitionRecord[]>(
    definitionRows(scope, allDefinitions, definitionIds),
  );
  return withDefinitionOptions(tx, scope, rows.map(masterView));
}

export async function attributeDefinitionDetails(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  const [definition] = await readAttributeDefinitions(tx, scope, [id]);
  if (!definition) throw new DomainError("NOT_FOUND", 404);
  return definition;
}

export async function listAttributeGroups(tx: DbTx, scope: Scope, q: string) {
  const rows = await tx.inventoryAttributeGroup.findMany({
    where: {
      ...attributeScope(scope),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: "insensitive" } },
              { name: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    select: masterFields,
  });
  return {
    items: rows.map((row) => attributeGroupView.parse(masterView(row))),
  };
}

export async function attributeGroupDetails(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  const row = await tx.inventoryAttributeGroup.findFirst({
    where: { ...attributeScope(scope), id },
    select: masterFields,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return attributeGroupView.parse(masterView(row));
}

const conflict = (code: string, detail?: Record<string, unknown>) =>
  Object.assign(new DomainError(code, 409), { detail });

function checkVersion(row: { version: number }, version: number) {
  if (row.version !== version) throw conflict("ATTRIBUTE_VERSION_CONFLICT");
}
const versioned = () => ({ version: { increment: 1 }, updatedAt: new Date() });

export async function addAttributeGroup(
  tx: DbTx,
  scope: Scope,
  input: AttributeGroupCreate,
) {
  if (
    await tx.inventoryAttributeGroup.findFirst({
      where: { ...attributeScope(scope), code: input.code },
      select: { id: true },
    })
  )
    throw conflict("ATTRIBUTE_GROUP_CODE_CONFLICT");
  const row = await tx.inventoryAttributeGroup.create({
    data: { ...ids(scope), ...input },
    select: masterFields,
  });
  await audit(tx, scope, "inventory.attribute_group.created", row.id);
  return attributeGroupView.parse(masterView(row));
}

export async function updateAttributeGroup(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, ...changes }: AttributeGroupPatch,
) {
  checkVersion(await attributeGroupDetails(tx, scope, id), version);
  const updated = await tx.inventoryAttributeGroup.updateMany({
    where: { ...attributeScope(scope), id, version },
    data: { ...changes, ...versioned() },
  });
  if (!updated.count) throw conflict("ATTRIBUTE_VERSION_CONFLICT");
  await audit(tx, scope, "inventory.attribute_group.updated", id, {
    fields: Object.keys(changes),
  });
  return attributeGroupDetails(tx, scope, id);
}

const selection = (kind: string) => kind === "single" || kind === "multi";
const numeric = (kind: string) =>
  kind === "integer" || kind === "decimal" || kind === "measurement";
const textual = (kind: string) => kind === "text" || kind === "multiline";

type DefinitionRulesInput = Pick<
  AttributeDefinitionCreate,
  | "kind"
  | "unitCode"
  | "translatable"
  | "minNumeric"
  | "maxNumeric"
  | "precision"
  | "maxLength"
  | "minOptions"
  | "maxOptions"
>;

function validateDefinitionConfig(next: DefinitionRulesInput) {
  const {
    kind,
    unitCode,
    minNumeric,
    maxNumeric,
    precision,
    translatable,
    maxLength,
    minOptions,
    maxOptions,
  } = next;
  if (
    kind === "measurement"
      ? !unitCode || !technicalUnit(unitCode)
      : unitCode != null
  )
    throw new DomainError("ATTRIBUTE_DEFINITION_UNIT_INVALID");
  if (
    (minNumeric != null || maxNumeric != null || precision != null) &&
    !numeric(kind)
  )
    throw new DomainError("ATTRIBUTE_DEFINITION_NUMERIC_RULE_INVALID");
  if (kind === "integer" && precision != null && precision !== 0)
    throw new DomainError("ATTRIBUTE_DEFINITION_NUMERIC_RULE_INVALID");
  if (
    minNumeric != null &&
    maxNumeric != null &&
    compareAttributeNumbers(minNumeric, maxNumeric) > 0
  )
    throw new DomainError("ATTRIBUTE_DEFINITION_NUMERIC_RULE_INVALID");
  if ((translatable || maxLength != null) && !textual(kind))
    throw new DomainError("ATTRIBUTE_DEFINITION_TEXT_RULE_INVALID");
  if ((minOptions != null || maxOptions != null) && !selection(kind))
    throw new DomainError("ATTRIBUTE_DEFINITION_OPTION_RULE_INVALID");
  if (
    (minOptions ?? 0) > (maxOptions ?? 100) ||
    (kind === "single" && ((minOptions ?? 1) !== 1 || (maxOptions ?? 1) !== 1))
  )
    throw new DomainError("ATTRIBUTE_DEFINITION_OPTION_RULE_INVALID");
}

export function definitionAttributeRules(
  definition: DefinitionRulesInput & Pick<AttributeValidationRules, "options">,
): AttributeValidationRules {
  const {
    kind,
    unitCode,
    translatable,
    minNumeric,
    maxNumeric,
    precision,
    maxLength,
    minOptions,
    maxOptions,
    options,
  } = definition;
  return {
    kind,
    unitCode,
    translatable,
    minNumeric,
    maxNumeric,
    precision,
    maxLength,
    minOptions,
    maxOptions,
    options,
  };
}

export function normalizeAttributeDefault(
  value: AttributeValue | null,
  rules: AttributeValidationRules,
  retainedOptionIds: readonly string[] = [],
) {
  if (value === null) return null;
  const result = validateAttributeValue(value, rules, retainedOptionIds);
  if (result.issue !== null)
    throw Object.assign(new DomainError("ATTRIBUTE_DEFAULT_INVALID"), {
      detail: { issue: result.issue },
    });
  return result.value;
}

export function retainedDefaultOptions(value: AttributeValue | null) {
  return value && "optionIds" in value ? value.optionIds : [];
}

function defaultData(value: AttributeValue | null) {
  return value === null ? Prisma.DbNull : json(value);
}

async function requireActiveGroup(tx: DbTx, scope: Scope, id: string) {
  const { active } = await attributeGroupDetails(tx, scope, id);
  if (!active) throw conflict("ATTRIBUTE_GROUP_INACTIVE");
}

export async function addAttributeDefinition(
  tx: DbTx,
  scope: Scope,
  input: AttributeDefinitionCreate,
) {
  await requireActiveGroup(tx, scope, input.groupId);
  if (
    await tx.inventoryAttributeDefinition.findFirst({
      where: { ...attributeScope(scope), code: input.code },
      select: { id: true },
    })
  )
    throw conflict("ATTRIBUTE_DEFINITION_CODE_CONFLICT");
  validateDefinitionConfig(input);
  const { defaultValue, ...changes } = input;
  const normalized = normalizeAttributeDefault(
    defaultValue ?? null,
    definitionAttributeRules(input),
  );
  const { id } = await tx.inventoryAttributeDefinition.create({
    data: { ...ids(scope), ...changes, defaultValue: defaultData(normalized) },
    select: { id: true },
  });
  await audit(tx, scope, "inventory.attribute_definition.created", id);
  return attributeDefinitionDetails(tx, scope, id);
}

const validationFields = [
  "kind",
  "unitCode",
  "translatable",
  "minNumeric",
  "maxNumeric",
  "precision",
  "maxLength",
  "minOptions",
  "maxOptions",
] as const;
export type AttributeDefinitionConstraints = Pick<
  AttributeDefinitionView,
  (typeof validationFields)[number]
>;

function equalRuleValue(
  field: (typeof validationFields)[number],
  next: AttributeDefinitionConstraints,
  old: AttributeDefinitionConstraints,
) {
  const [first, second] = [next[field], old[field]];
  if (
    (field === "minNumeric" || field === "maxNumeric") &&
    typeof first === "string" &&
    typeof second === "string"
  )
    return compareAttributeNumbers(first, second) === 0;
  return first === second;
}

async function requireCompatibleConstraints(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  definition: AttributeDefinitionView,
  next: AttributeDefinitionConstraints,
) {
  const affected = {
    categoryCount: definition.categoryCount,
    articleCount: definition.articleCount,
  };
  if (
    (next.kind !== definition.kind || next.unitCode !== definition.unitCode) &&
    (affected.categoryCount > 0 ||
      affected.articleCount > 0 ||
      (definition.options.length > 0 && !selection(next.kind)))
  ) {
    throw conflict("ATTRIBUTE_DEFINITION_IN_USE", affected);
  }
  if (affected.articleCount > 0) {
    const optionCount = Prisma.sql`(SELECT count(*) FROM "InventoryArticleAttributeOption" link
      WHERE (link."workspaceId", link."projectId", link."valueId") =
        (v."workspaceId", v."projectId", v.id))`;
    const conditions = [
      next.minNumeric != null &&
        Prisma.sql`v."numericValue" < ${next.minNumeric}::numeric`,
      next.maxNumeric != null &&
        Prisma.sql`v."numericValue" > ${next.maxNumeric}::numeric`,
      next.precision != null &&
        Prisma.sql`scale(trim_scale(v."numericValue")) > ${next.precision}`,
      textual(next.kind) &&
        !next.translatable &&
        Prisma.sql`v.translations <> '{}'::jsonb`,
      next.maxLength != null &&
        Prisma.sql`(char_length(v."textValue") > ${next.maxLength} OR
        EXISTS (SELECT 1 FROM jsonb_each_text(v.translations) parts WHERE char_length(parts.value) > ${next.maxLength}))`,
      next.minOptions != null &&
        Prisma.sql`${optionCount} < ${next.minOptions}`,
      next.maxOptions != null &&
        Prisma.sql`${optionCount} > ${next.maxOptions}`,
    ].filter((condition): condition is Prisma.Sql => Boolean(condition));
    if (conditions.length) {
      const [incompatible] = await tx.$queryRaw<{ result: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM "InventoryArticleAttribute" v
          WHERE v."workspaceId" = ${workspaceId}::uuid AND v."projectId" = ${projectId}::uuid
            AND v."definitionId" = ${definition.id}::uuid AND (${Prisma.join(conditions, " OR ")})
        ) AS result
      `;
      if (incompatible?.result)
        throw conflict("ATTRIBUTE_DEFINITION_IN_USE", affected);
    }
  }
  if (affected.categoryCount === 0) return;
  const defaults = await tx.inventoryCategoryAttribute.findMany({
    where: {
      workspaceId,
      projectId,
      definitionId: definition.id,
      defaultValue: { not: Prisma.DbNull },
    },
    select: { defaultValue: true },
  });
  const rules = definitionAttributeRules({
    ...next,
    options: definition.options,
  });
  for (const row of defaults) {
    const value = row.defaultValue as AttributeValue;
    if (
      validateAttributeValue(
        value,
        rules,
        "optionIds" in value ? value.optionIds : [],
      ).issue !== null
    )
      throw conflict("ATTRIBUTE_DEFINITION_IN_USE", affected);
  }
}

export async function updateAttributeDefinition(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, defaultValue, ...changes }: AttributeDefinitionPatch,
) {
  const old = await attributeDefinitionDetails(tx, scope, id);
  checkVersion(old, version);
  if (changes.groupId !== undefined && changes.groupId !== old.groupId)
    await requireActiveGroup(tx, scope, changes.groupId);
  const next = { ...old, ...changes };
  if (
    (next.kind !== old.kind || next.variantAxis !== old.variantAxis) &&
    (await tx.inventoryVariantGroup.count({
      where: { ...attributeScope(scope), axisIds: { has: id } },
    }))
  )
    throw conflict("INVENTORY_VARIANT_AXIS_IN_USE");
  validateDefinitionConfig(next);
  const validationChanged = validationFields.some(
    (field) => !equalRuleValue(field, next, old),
  );
  if (validationChanged)
    await requireCompatibleConstraints(tx, scope, old, next);
  let normalized: AttributeValue | null | undefined;
  if (defaultValue !== undefined || validationChanged) {
    const selected =
      defaultValue === undefined ? old.defaultValue : defaultValue;
    normalized = normalizeAttributeDefault(
      selected,
      definitionAttributeRules(next),
      retainedDefaultOptions(old.defaultValue),
    );
  }
  const updated = await tx.inventoryAttributeDefinition.updateMany({
    where: { ...attributeScope(scope), id, version },
    data: {
      ...changes,
      ...(normalized === undefined
        ? {}
        : { defaultValue: defaultData(normalized) }),
      ...versioned(),
    },
  });
  if (!updated.count) throw conflict("ATTRIBUTE_VERSION_CONFLICT");
  await audit(tx, scope, "inventory.attribute_definition.updated", id, {
    fields: [
      ...Object.keys(changes),
      ...(defaultValue === undefined ? [] : ["defaultValue"]),
    ],
  });
  return attributeDefinitionDetails(tx, scope, id);
}

async function attributeOptionDetails(
  tx: DbTx,
  scope: Scope,
  definitionId: string,
  id: string,
) {
  const row = await tx.inventoryAttributeOption.findFirst({
    where: { ...attributeScope(scope), definitionId, id },
    select: optionFields,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return attributeOptionView.parse(masterView(row));
}

export async function addAttributeOption(
  tx: DbTx,
  scope: Scope,
  definitionId: string,
  input: AttributeOptionCreate,
) {
  const definition = await attributeDefinitionDetails(tx, scope, definitionId);
  if (!definition.active) throw conflict("ATTRIBUTE_DEFINITION_INACTIVE");
  if (!selection(definition.kind))
    throw new DomainError("ATTRIBUTE_OPTIONS_UNSUPPORTED");
  if (definition.options.some(({ code }) => code === input.code))
    throw conflict("ATTRIBUTE_OPTION_CODE_CONFLICT");
  const row = await tx.inventoryAttributeOption.create({
    data: { ...ids(scope), definitionId, ...input },
    select: optionFields,
  });
  await audit(tx, scope, "inventory.attribute_option.created", row.id, {
    definitionId,
  });
  return attributeOptionView.parse(masterView(row));
}

export async function updateAttributeOption(
  tx: DbTx,
  scope: Scope,
  definitionId: string,
  id: string,
  { version, ...changes }: AttributeOptionPatch,
) {
  const definition = await attributeDefinitionDetails(tx, scope, definitionId);
  const old = await attributeOptionDetails(tx, scope, definitionId, id);
  checkVersion(old, version);
  if (!definition.active && !old.active && changes.active)
    throw conflict("ATTRIBUTE_DEFINITION_INACTIVE");
  const updated = await tx.inventoryAttributeOption.updateMany({
    where: { ...attributeScope(scope), definitionId, id, version },
    data: { ...changes, ...versioned() },
  });
  if (!updated.count) throw conflict("ATTRIBUTE_VERSION_CONFLICT");
  await audit(tx, scope, "inventory.attribute_option.updated", id, {
    definitionId,
    fields: Object.keys(changes),
  });
  return attributeOptionDetails(tx, scope, definitionId, id);
}
