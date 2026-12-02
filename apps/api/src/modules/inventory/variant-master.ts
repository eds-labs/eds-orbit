import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { z } from "zod";
import type { RouteContext } from "../../platform/http/routes.ts";
import { audit, DomainError } from "../../shared.ts";
import { articleMasterInput } from "./article-master-schemas.ts";
import { validateNewItemGroup } from "./article-classification.ts";
import { validateNewArticleMakerLinks } from "./article-manufacturer.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";
import {
  assertNoNewActiveAttributeIssues,
  compareGroupAttributeQuality,
  groupAttributeQuality,
} from "./variant-attributes.ts";
import {
  articleEffectiveCategories,
  effectiveVariantMaster,
} from "./variant-effective.ts";

const idSchema = z.uuid();
const revision = z.int().positive().max(2147483646);
const ids = z
  .array(idSchema)
  .max(500)
  .refine((items) => new Set(items).size === items.length);
const scalarSchema = articleMasterInput
  .pick({
    originCountry: true,
    customsCode: true,
    customsSystem: true,
  })
  .extend({
    manufacturerId: idSchema.nullable(),
    brandId: idSchema.nullable(),
    itemGroupId: idSchema.nullable(),
  })
  .required();
const defaultsSchema = scalarSchema.extend({
  categoryIds: ids,
  primaryCategoryId: idSchema.nullable(),
  tagIds: ids,
});
const groupWrite = defaultsSchema.extend({ version: revision });
export const variantMasterFields = [
  "manufacturerId",
  "brandId",
  "itemGroupId",
  "originCountry",
  "customs",
  "primaryCategory",
] as const;
const fieldList = z
  .array(z.enum(variantMasterFields))
  .max(variantMasterFields.length)
  .refine((items) => new Set(items).size === items.length);
const policySchema = z.strictObject({
  emptyFields: fieldList,
  withoutGroupCategories: z.boolean(),
  withoutGroupTags: z.boolean(),
  excludedCategoryIds: ids,
  excludedTagIds: ids,
});
const childWrite = policySchema.extend({
  version: revision,
  groupVersion: revision,
  reset: fieldList.default([]),
});
const choice = z.strictObject({
  id: idSchema,
  name: z.string(),
  active: z.boolean(),
});
const choicesSchema = z.strictObject({
  manufacturers: z.array(choice),
  brands: z.array(choice),
  itemGroups: z.array(choice),
  categories: z.array(choice),
  tags: z.array(choice),
});
const groupView = z.strictObject({
  groupId: idSchema,
  version: revision,
  active: z.boolean(),
  defaults: defaultsSchema,
  choices: choicesSchema,
  affectedVariants: z.int().nonnegative(),
});
const impactView = z.strictObject({
  affectedVariants: z.int().nonnegative(),
  overrideCount: z.int().nonnegative(),
  explicitEmptyCount: z.int().nonnegative(),
  newlyMissingRequired: z.int().nonnegative(),
  newlyInvalid: z.int().nonnegative(),
  blocked: z.boolean(),
  issues: z.array(
    z.strictObject({
      articleId: idSchema,
      sku: z.string(),
      definitionId: idSchema,
      active: z.boolean(),
      issue: z.string(),
    }),
  ),
});
const childView = z.strictObject({
  groupId: idSchema,
  groupVersion: revision,
  version: revision,
  own: defaultsSchema,
  inherited: defaultsSchema,
  effective: defaultsSchema,
  policy: policySchema,
  primaryConflict: z.boolean(),
  choices: choicesSchema,
});
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const blank = {
  manufacturerId: null,
  brandId: null,
  itemGroupId: null,
  originCountry: null,
  customsCode: null,
  customsSystem: null,
};
const scalarSelect = {
  manufacturerId: true,
  brandId: true,
  itemGroupId: true,
  originCountry: true,
  customsCode: true,
  customsSystem: true,
} as const;

async function groupFor(tx: DbTx, scope: Scope, groupId: string) {
  const group = await tx.inventoryVariantGroup.findFirst({
    where: { ...tenant(scope), id: groupId },
    select: { id: true, version: true, active: true },
  });
  if (!group) throw new DomainError("NOT_FOUND", 404);
  return group;
}

async function listChoices(tx: DbTx, scope: Scope) {
  const where = tenant(scope);
  const fields = { id: true, name: true, active: true } as const;
  const [makers, brands, itemGroups, categories, tags] = await Promise.all([
    tx.inventoryManufacturer.findMany({
      where,
      select: { id: true, displayName: true, active: true, partnerId: true },
    }),
    tx.inventoryBrand.findMany({
      where,
      select: fields,
      orderBy: { name: "asc" },
    }),
    tx.inventoryItemGroup.findMany({
      where,
      select: fields,
      orderBy: { name: "asc" },
    }),
    tx.$queryRaw<z.infer<typeof choice>[]>`
      SELECT id,name,public.inventory_category_effective_active("workspaceId","projectId",id) AS active
      FROM "InventoryCategory" WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      ORDER BY name,id
    `,
    tx.erpTag.findMany({
      where: { ...where, domain: "inventory.article" },
      select: fields,
      orderBy: { name: "asc" },
    }),
  ]);
  const partners = await tx.financeCounterparty.findMany({
    where: {
      ...where,
      id: {
        in: makers.flatMap(({ partnerId }) => (partnerId ? [partnerId] : [])),
      },
    },
    select: { id: true, name: true },
  });
  const names = new Map(partners.map(({ id, name }) => [id, name]));
  const manufacturers = makers
    .map(({ id, displayName, active, partnerId }) => ({
      id,
      name: displayName ?? names.get(partnerId ?? "") ?? id,
      active,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { manufacturers, brands, itemGroups, categories, tags };
}

async function groupDefaults(tx: DbTx, scope: Scope, groupId: string) {
  const where = { ...tenant(scope), groupId };
  const [saved, categories, tags] = await Promise.all([
    tx.inventoryVariantMaster.findFirst({ where, select: scalarSelect }),
    tx.inventoryVariantGroupCategory.findMany({
      where,
      orderBy: { categoryId: "asc" },
    }),
    tx.inventoryVariantGroupTag.findMany({ where, orderBy: { tagId: "asc" } }),
  ]);
  return {
    ...(saved ?? blank),
    categoryIds: categories.map(({ categoryId }) => categoryId),
    primaryCategoryId:
      categories.find(({ isPrimary }) => isPrimary)?.categoryId ?? null,
    tagIds: tags.map(({ tagId }) => tagId),
  };
}

async function readGroup(tx: DbTx, scope: Scope, groupId: string) {
  const group = await groupFor(tx, scope, groupId);
  const [defaults, choices, affectedVariants] = await Promise.all([
    groupDefaults(tx, scope, groupId),
    listChoices(tx, scope),
    tx.inventoryVariant.count({ where: { ...tenant(scope), groupId } }),
  ]);
  return {
    groupId,
    version: group.version,
    active: group.active,
    defaults,
    choices,
    affectedVariants,
  };
}

async function readChild(tx: DbTx, scope: Scope, articleId: string) {
  const where = { ...tenant(scope), articleId };
  const variant = await tx.inventoryVariant.findFirst({
    where,
    select: { groupId: true },
  });
  if (!variant) throw new DomainError("NOT_FOUND", 404);
  const groupId = variant.groupId;
  const [
    group,
    inherited,
    local,
    effective,
    categories,
    tags,
    effectiveCategories,
    effectiveTags,
    policy,
    categoryExclusions,
    tagExclusions,
    choices,
  ] = await Promise.all([
    groupFor(tx, scope, groupId),
    groupDefaults(tx, scope, groupId),
    tx.inventoryArticle.findFirstOrThrow({
      where: { ...tenant(scope), id: articleId },
      select: { ...scalarSelect, version: true },
    }),
    effectiveVariantMaster(tx, scope, { id: articleId }),
    tx.inventoryArticleCategory.findMany({
      where,
      orderBy: { categoryId: "asc" },
    }),
    tx.inventoryArticleTag.findMany({ where, orderBy: { tagId: "asc" } }),
    articleEffectiveCategories(tx, scope, articleId),
    tx.$queryRaw<{ tagId: string }[]>`
      SELECT "tagId" FROM "InventoryEffectiveArticleTag"
      WHERE "workspaceId"=${scope.workspaceId}::uuid AND "projectId"=${scope.projectId}::uuid AND "articleId"=${articleId}::uuid
      ORDER BY "tagId"
    `,
    tx.inventoryVariantMasterPolicy.findFirst({
      where,
      select: {
        emptyFields: true,
        withoutGroupCategories: true,
        withoutGroupTags: true,
      },
    }),
    tx.inventoryVariantCategoryExclusion.findMany({
      where,
      orderBy: { categoryId: "asc" },
    }),
    tx.inventoryVariantTagExclusion.findMany({
      where,
      orderBy: { tagId: "asc" },
    }),
    listChoices(tx, scope),
  ]);
  const { version, ...ownScalars } = local;
  const { groupId: _effectiveGroup, ...effectiveScalars } = effective;
  return {
    groupId,
    groupVersion: group.version,
    version,
    own: {
      ...ownScalars,
      categoryIds: categories.map(({ categoryId }) => categoryId),
      primaryCategoryId:
        categories.find(({ isPrimary }) => isPrimary)?.categoryId ?? null,
      tagIds: tags.map(({ tagId }) => tagId),
    },
    inherited,
    effective: {
      ...effectiveScalars,
      ...effectiveCategories,
      tagIds: effectiveTags.map(({ tagId }) => tagId),
    },
    policy: {
      emptyFields: (policy?.emptyFields ?? []) as z.infer<typeof fieldList>,
      withoutGroupCategories: policy?.withoutGroupCategories ?? false,
      withoutGroupTags: policy?.withoutGroupTags ?? false,
      excludedCategoryIds: categoryExclusions.map(
        ({ categoryId }) => categoryId,
      ),
      excludedTagIds: tagExclusions.map(({ tagId }) => tagId),
    },
    primaryConflict:
      !!inherited.primaryCategoryId &&
      !effectiveCategories.primaryCategoryId &&
      !policy?.emptyFields.includes("primaryCategory") &&
      !policy?.withoutGroupCategories,
    choices,
  };
}

function checkLinks(
  next: string[],
  previous: string[],
  choices: z.infer<typeof choice>[],
  inactiveCode: string,
) {
  const allowed = new Map(choices.map(({ id, active }) => [id, active]));
  for (const id of next) {
    if (!allowed.has(id)) throw new DomainError("NOT_FOUND", 404);
    if (!previous.includes(id) && !allowed.get(id))
      throw new DomainError(inactiveCode, 409);
  }
}

async function writeGroup(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  input: z.infer<typeof groupWrite>,
) {
  const current = await readGroup(tx, scope, groupId);
  if (!current.active)
    throw new DomainError("INVENTORY_VARIANT_GROUP_ARCHIVED", 409);
  const { version, categoryIds, primaryCategoryId, tagIds, ...scalars } = input;
  if (current.version !== version)
    throw new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
  if (primaryCategoryId && !categoryIds.includes(primaryCategoryId))
    throw new DomainError("ARTICLE_PRIMARY_CATEGORY_INVALID", 400);
  if (scalars.customsSystem && !scalars.customsCode)
    throw new DomainError("ARTICLE_CUSTOMS_CODE_REQUIRED", 400);
  await validateNewArticleMakerLinks(tx, scope, scalars, current.defaults);
  await validateNewItemGroup(
    tx,
    scope,
    scalars.itemGroupId,
    current.defaults.itemGroupId,
  );
  checkLinks(
    categoryIds,
    current.defaults.categoryIds,
    current.choices.categories,
    "ARTICLE_CATEGORY_INACTIVE",
  );
  checkLinks(
    tagIds,
    current.defaults.tagIds,
    current.choices.tags,
    "INVENTORY_ARTICLE_TAG_INACTIVE",
  );
  if (
    primaryCategoryId &&
    primaryCategoryId !== current.defaults.primaryCategoryId
  )
    checkLinks(
      [primaryCategoryId],
      [],
      current.choices.categories,
      "ARTICLE_CATEGORY_INACTIVE",
    );
  const where = { ...tenant(scope), groupId };
  const { count } = await tx.inventoryVariantGroup.updateMany({
    where: { ...tenant(scope), id: groupId, version },
    data: { version: { increment: 1 }, updatedAt: new Date() },
  });
  if (!count) throw new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
  await tx.inventoryVariantMaster.upsert({
    where: { projectId_groupId: { projectId: scope.projectId, groupId } },
    create: { ...where, ...scalars },
    update: scalars,
  });
  await tx.inventoryVariantGroupCategory.deleteMany({ where });
  await tx.inventoryVariantGroupTag.deleteMany({ where });
  if (categoryIds.length)
    await tx.inventoryVariantGroupCategory.createMany({
      data: categoryIds.map((categoryId) => ({
        ...where,
        categoryId,
        isPrimary: categoryId === primaryCategoryId,
      })),
    });
  if (tagIds.length)
    await tx.inventoryVariantGroupTag.createMany({
      data: tagIds.map((tagId) => ({ ...where, tagId })),
    });
  return current.affectedVariants;
}

async function effectiveGroupSnapshot(tx: DbTx, scope: Scope, groupId: string) {
  const values = await tx.$queryRaw<{ articleId: string; fingerprint: string }[]>`
    SELECT m."articleId", jsonb_build_array(m."manufacturerId",m."brandId",m."itemGroupId",
      m."originCountry",m."customsCode",m."customsSystem",
      (SELECT jsonb_agg(jsonb_build_array(c."categoryId",c."isPrimary") ORDER BY c."categoryId")
        FROM "InventoryEffectiveArticleCategory" c
        WHERE (c."workspaceId",c."projectId",c."articleId")=(m."workspaceId",m."projectId",m."articleId")),
      (SELECT jsonb_agg(t."tagId" ORDER BY t."tagId") FROM "InventoryEffectiveArticleTag" t
        WHERE (t."workspaceId",t."projectId",t."articleId")=(m."workspaceId",m."projectId",m."articleId"))
      )::text AS fingerprint
    FROM "InventoryEffectiveArticleMaster" m
    WHERE (m."workspaceId",m."projectId",m."groupId")=(${scope.workspaceId}::uuid,${scope.projectId}::uuid,${groupId}::uuid)
  `;
  return new Map(values.map(({ articleId, fingerprint }) => [articleId, fingerprint]));
}

async function previewGroup(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  input: z.infer<typeof groupWrite>,
) {
  const [before, existing] = await Promise.all([
    groupAttributeQuality(tx, scope, groupId),
    effectiveGroupSnapshot(tx, scope, groupId),
  ]);
  await tx.$executeRaw`SAVEPOINT variant_master_impact`;
  try {
    await writeGroup(tx, scope, groupId, input);
    const [after, next] = await Promise.all([
      groupAttributeQuality(tx, scope, groupId),
      effectiveGroupSnapshot(tx, scope, groupId),
    ]);
    const results = compareGroupAttributeQuality(before, after);
    const changed = [...next].filter(([id, snapshot]) => existing.get(id) !== snapshot).length;
    return { ...results, affectedVariants: Math.max(changed, results.affectedVariants) };
  } finally {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT variant_master_impact`;
    await tx.$executeRaw`RELEASE SAVEPOINT variant_master_impact`;
  }
}

async function saveGroup(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  input: z.infer<typeof groupWrite>,
) {
  const before = await groupAttributeQuality(tx, scope, groupId);
  const affectedVariants = await writeGroup(tx, scope, groupId, input);
  assertNoNewActiveAttributeIssues(
    before,
    await groupAttributeQuality(tx, scope, groupId),
  );
  await audit(tx, scope, "inventory.variant_group.master_updated", groupId, {
    categoryCount: input.categoryIds.length,
    tagCount: input.tagIds.length,
    affectedVariants,
  });
  return readGroup(tx, scope, groupId);
}

async function saveChild(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: z.infer<typeof childWrite>,
) {
  const current = await readChild(tx, scope, articleId);
  const {
    groupVersion,
    version,
    reset,
    excludedCategoryIds,
    excludedTagIds,
    ...policy
  } = input;
  if (current.version !== version || current.groupVersion !== groupVersion)
    throw new DomainError("INVENTORY_VARIANT_VERSION_CONFLICT", 409);
  const availableCategories = new Set([
    ...current.inherited.categoryIds,
    ...current.policy.excludedCategoryIds,
  ]);
  const availableTags = new Set([
    ...current.inherited.tagIds,
    ...current.policy.excludedTagIds,
  ]);
  if (
    excludedCategoryIds.some((id) => !availableCategories.has(id)) ||
    excludedTagIds.some((id) => !availableTags.has(id))
  )
    throw new DomainError("INVENTORY_VARIANT_EXCLUSION_INVALID", 400);
  const before = await groupAttributeQuality(tx, scope, current.groupId);
  const cleared = new Set([...reset, ...policy.emptyFields]);
  if (cleared.has("primaryCategory"))
    await tx.inventoryArticleCategory.updateMany({
      where: { ...tenant(scope), articleId, isPrimary: true },
      data: { isPrimary: false },
    });
  const data = Object.fromEntries(
    [...cleared].flatMap((key) =>
      key === "customs"
        ? [
            ["customsCode", null],
            ["customsSystem", null],
          ]
        : key === "primaryCategory"
          ? []
          : [[key, null]],
    ),
  );
  const { count } = await tx.inventoryArticle.updateMany({
    where: { ...tenant(scope), id: articleId, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (!count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  const where = { ...tenant(scope), articleId };
  await tx.inventoryVariantMasterPolicy.upsert({
    where: { projectId_articleId: { projectId: scope.projectId, articleId } },
    create: { ...where, ...policy },
    update: policy,
  });
  await tx.inventoryVariantCategoryExclusion.deleteMany({ where });
  await tx.inventoryVariantTagExclusion.deleteMany({ where });
  if (excludedCategoryIds.length)
    await tx.inventoryVariantCategoryExclusion.createMany({
      data: excludedCategoryIds.map((categoryId) => ({ ...where, categoryId })),
    });
  if (excludedTagIds.length)
    await tx.inventoryVariantTagExclusion.createMany({
      data: excludedTagIds.map((tagId) => ({ ...where, tagId })),
    });
  assertNoNewActiveAttributeIssues(
    before,
    await groupAttributeQuality(tx, scope, current.groupId),
  );
  await audit(tx, scope, "inventory.variant.master_policy_updated", articleId, {
    groupId: current.groupId,
    groupVersion,
    resets: reset,
    emptyFields: policy.emptyFields,
    excludedCategoryIds,
    excludedTagIds,
  });
  return readChild(tx, scope, articleId);
}

export function registerVariantMasterRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const group = base + "/variant-groups/:id/master-defaults";
  const child = base + "/articles/:id/variant-master";
  app.get(group, contract(groupView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      readGroup(tx, scope, idSchema.parse(id)),
    ),
  );
  app.post(
    group + "/impact",
    contract(impactView, { body: groupWrite }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return previewGroup(
          tx,
          scope,
          idSchema.parse(id),
          groupWrite.parse(req.body),
        );
      }),
  );
  app.patch(group, contract(groupView, { body: groupWrite }), (req) =>
    inModule(auth, req, WRITE, async (tx, scope, { id }) => {
      await requireInventoryAccess(tx, scope, true);
      return saveGroup(
        tx,
        scope,
        idSchema.parse(id),
        groupWrite.parse(req.body),
      );
    }),
  );
  app.get(child, contract(childView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      readChild(tx, scope, idSchema.parse(id)),
    ),
  );
  app.patch(child, contract(childView, { body: childWrite }), (req) =>
    inModule(auth, req, WRITE, async (tx, scope, { id }) => {
      await requireInventoryAccess(tx, scope, true);
      return saveChild(
        tx,
        scope,
        idSchema.parse(id),
        childWrite.parse(req.body),
      );
    }),
  );
}
