import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { gtinKind } from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { salesQuantityToBaseUnits } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import {
  logisticsPackageInput,
  type ArticleLogistics,
  type ArticleLogisticsInput,
  type ArticleLogisticsSummary,
  type LogisticsPackageInput,
  type VariantGroupLogisticsInput,
} from "../../../../../packages/schemas/src/inventory-article-logistics.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredValidateShippingClass } from "../../platform/modules/contributions.ts";
import { audit, DomainError } from "../../shared.ts";
import { listIdentifiers } from "./identifiers.ts";
import { identifierView } from "./identity-schemas.ts";
import { articleUnits } from "./units.ts";

type Fields = Omit<ArticleLogisticsSummary, "volumeMm3">;
type Dimensions = Pick<Fields, "lengthMm" | "widthMm" | "heightMm">;
type ScopedProject = Pick<Scope, "workspaceId" | "projectId">;
const project = ({ workspaceId, projectId }: ScopedProject) => ({
  workspaceId,
  projectId,
});
const packageRows = z.array(logisticsPackageInput);

const emptyFields: Fields = {
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  netWeightGrams: null,
  shippingWeightGrams: null,
  shippingClassId: null,
  separatelyShipped: false,
};

function volume({ lengthMm, widthMm, heightMm }: Dimensions) {
  return lengthMm === null || widthMm === null || heightMm === null
    ? null
    : lengthMm * widthMm * heightMm;
}

function summary({
  lengthMm,
  widthMm,
  heightMm,
  netWeightGrams,
  shippingWeightGrams,
  shippingClassId,
  separatelyShipped,
}: Fields = emptyFields): ArticleLogisticsSummary {
  return {
    lengthMm,
    widthMm,
    heightMm,
    netWeightGrams,
    shippingWeightGrams,
    shippingClassId,
    separatelyShipped,
    volumeMm3: volume({ lengthMm, widthMm, heightMm }),
  };
}

async function records(
  tx: DbTx,
  scope: ScopedProject,
  articleIds: readonly string[],
) {
  const variants = await tx.inventoryVariant.findMany({
    where: { ...project(scope), articleId: { in: [...articleIds] } },
    select: { articleId: true, groupId: true },
  });
  const groupIds = [...new Set(variants.map(({ groupId }) => groupId))];
  const rows = await tx.inventoryArticleLogistics.findMany({
    where: {
      ...project(scope),
      OR: [
        { articleId: { in: [...articleIds] } },
        { groupId: { in: groupIds } },
      ],
    },
  });
  const byGroup = new Map(
    rows.flatMap((row) => (row.groupId ? [[row.groupId, row] as const] : [])),
  );
  const byArticle = new Map(
    rows.flatMap((row) =>
      row.articleId ? [[row.articleId, row] as const] : [],
    ),
  );
  const variantGroups = new Map(
    variants.map(({ articleId, groupId }) => [articleId, groupId]),
  );
  return new Map(
    articleIds.map((articleId) => {
      const own = byArticle.get(articleId);
      const groupId = variantGroups.get(articleId) ?? null;
      const inheritedFromGroupId =
        groupId && (!own || own.inherit) ? groupId : null;
      const effective = inheritedFromGroupId
        ? byGroup.get(inheritedFromGroupId)
        : own;
      return [
        articleId,
        { own, groupId, inheritedFromGroupId, effective },
      ] as const;
    }),
  );
}

/** Exact article data for the already-authorized Logistics shipment operation. */
export async function shipmentArticleLogistics(
  tx: DbTx,
  scope: ScopedProject,
  articleIds: readonly string[],
) {
  if (!articleIds.length) return new Map<string, ArticleLogisticsSummary>();
  const entries = await records(tx, scope, articleIds);
  return new Map(
    Array.from(entries, ([id, { effective }]) => [id, summary(effective)]),
  );
}

async function unitQuantities(tx: DbTx, scope: Scope, articleId: string) {
  const options = new Map<string, number>();
  for (const unit of await articleUnits(tx, scope, articleId)) {
    if (!unit.roles.includes("packaging")) continue;
    const quantity = salesQuantityToBaseUnits(
      1,
      unit.numerator,
      unit.denominator,
    );
    if (quantity !== null && quantity > 0) options.set(unit.unitCode, quantity);
  }
  return options;
}

function validatePackages(
  packages: LogisticsPackageInput[],
  quantities: Map<string, number>,
) {
  const rows = new Map(packages.map((row) => [row.unitCode, row]));
  if (rows.size !== packages.length)
    throw new DomainError("INVENTORY_LOGISTICS_PACKAGE_UNIT_DUPLICATE", 409);
  return packages.map((row) => {
    const baseQuantity = quantities.get(row.unitCode);
    if (baseQuantity === undefined)
      throw new DomainError("INVENTORY_LOGISTICS_PACKAGE_UNIT_INVALID", 409);
    if (row.level === "carton" && row.containsUnitCode !== null) {
      throw new DomainError(
        "INVENTORY_LOGISTICS_PACKAGE_RELATION_INVALID",
        409,
      );
    }
    if (row.level === "pallet") {
      const carton = row.containsUnitCode && rows.get(row.containsUnitCode);
      const cartonQuantity = carton && quantities.get(carton.unitCode);
      if (
        !carton ||
        carton.level !== "carton" ||
        !cartonQuantity ||
        baseQuantity < cartonQuantity ||
        baseQuantity % cartonQuantity !== 0
      ) {
        throw new DomainError(
          "INVENTORY_LOGISTICS_PACKAGE_RELATION_INVALID",
          409,
        );
      }
    }
    return { ...row, baseQuantity, volumeMm3: volume(row) };
  });
}

async function requireArticle(tx: DbTx, scope: Scope, articleId: string) {
  const row = await tx.inventoryArticle.findFirst({
    where: { ...project(scope), id: articleId },
    select: { id: true },
  });
  if (!row) throw new DomainError("INVENTORY_ARTICLE_NOT_FOUND", 404);
}

async function groupRecord(tx: DbTx, scope: Scope, groupId: string) {
  const group = await tx.inventoryVariantGroup.findFirst({
    where: { ...project(scope), id: groupId },
    select: { id: true },
  });
  if (!group) throw new DomainError("INVENTORY_VARIANT_GROUP_NOT_FOUND", 404);
  return tx.inventoryArticleLogistics.findFirst({
    where: { ...project(scope), groupId },
  });
}

async function validateShippingClass(
  tx: DbTx,
  scope: Scope,
  shippingClassId: string | null,
) {
  if (!shippingClassId) return;
  const validate = registeredValidateShippingClass();
  if (!validate)
    throw new DomainError("LOGISTICS_SHIPPING_CLASS_UNAVAILABLE", 409);
  await validate(tx, scope, shippingClassId);
}

function checkVersion(current: number, expected: number) {
  if (current !== expected)
    throw new DomainError("INVENTORY_LOGISTICS_VERSION_CONFLICT", 409);
}

function changes(scope: Scope, fields: Fields) {
  return { ...fields, updatedAt: new Date(), updatedBy: scope.userId };
}

/** Exact committed shipment article already resolved by the Logistics owner. */
export async function shipmentPackagingContents(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const [own, quantities] = await Promise.all([
    tx.inventoryArticleLogistics.findFirst({
      where: { ...project(scope), articleId },
      select: { packages: true },
    }),
    unitQuantities(tx, scope, articleId),
  ]);
  return {
    packages: validatePackages(
      packageRows.parse(own?.packages ?? []),
      quantities,
    ),
    unitOptions: Array.from(quantities, ([unitCode, baseQuantity]) => ({
      unitCode,
      baseQuantity,
    })),
  };
}

export async function readArticleLogistics(
  tx: DbTx,
  scope: Scope,
  articleId: string,
): Promise<ArticleLogistics> {
  await requireArticle(tx, scope, articleId);
  const [
    { own, groupId, inheritedFromGroupId, effective },
    quantities,
    identifiers,
  ] = await Promise.all([
    records(tx, scope, [articleId]).then((rows) => rows.get(articleId)!),
    unitQuantities(tx, scope, articleId),
    listIdentifiers(tx, scope, articleId),
  ]);
  const gtins = new Map<string, string[]>();
  for (const { unitCode, kind, value } of identifiers) {
    const identifierKind = identifierView.shape.kind.safeParse(kind);
    if (!unitCode || !identifierKind.success || !gtinKind(identifierKind.data))
      continue;
    const values = gtins.get(unitCode) ?? [];
    values.push(value);
    gtins.set(unitCode, values);
  }
  const unitOptions = Array.from(quantities, ([unitCode, baseQuantity]) => ({
    unitCode,
    baseQuantity,
    gtins: gtins.get(unitCode) ?? [],
  }));
  return {
    ...summary(effective),
    articleId,
    groupId,
    inheritedFromGroupId,
    version: own?.version ?? 0,
    unitOptions,
    packages: validatePackages(
      packageRows.parse(own?.packages ?? []),
      quantities,
    ),
  };
}

export async function updateArticleLogistics(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: ArticleLogisticsInput,
) {
  await requireArticle(tx, scope, articleId);
  const { own, groupId } = (await records(tx, scope, [articleId])).get(
    articleId,
  )!;
  const { version, ...value } = input;
  checkVersion(own?.version ?? 0, version);
  const inherit = "inherit" in value;
  if (inherit && !groupId)
    throw new DomainError("INVENTORY_LOGISTICS_INHERITANCE_UNAVAILABLE", 409);
  const { packages, ...fields } = inherit
    ? { ...emptyFields, packages: packageRows.parse(own?.packages ?? []) }
    : value;
  if (!inherit) {
    await validateShippingClass(tx, scope, fields.shippingClassId);
    validatePackages(packages, await unitQuantities(tx, scope, articleId));
  }
  const data = {
    ...changes(scope, fields),
    inherit,
    packages,
    version: version + 1,
  };
  if (own) {
    await tx.inventoryArticleLogistics.update({ where: { id: own.id }, data });
  } else {
    await tx.inventoryArticleLogistics.create({
      data: { ...ids(scope), ...data, articleId },
    });
  }
  await audit(tx, scope, "inventory.article.logistics.updated", articleId, {
    version: data.version,
    inherit,
  });
  return readArticleLogistics(tx, scope, articleId);
}

export async function readGroupLogistics(
  tx: DbTx,
  scope: Scope,
  groupId: string,
) {
  const own = await groupRecord(tx, scope, groupId);
  return { ...summary(own ?? undefined), groupId, version: own?.version ?? 0 };
}

export async function updateGroupLogistics(
  tx: DbTx,
  scope: Scope,
  groupId: string,
  input: VariantGroupLogisticsInput,
) {
  const own = await groupRecord(tx, scope, groupId);
  const { version, ...fields } = input;
  checkVersion(own?.version ?? 0, version);
  await validateShippingClass(tx, scope, fields.shippingClassId);
  const data = { ...changes(scope, fields), version: version + 1 };
  if (own) {
    await tx.inventoryArticleLogistics.update({ where: { id: own.id }, data });
  } else {
    await tx.inventoryArticleLogistics.create({
      data: { ...ids(scope), ...data, groupId },
    });
  }
  await audit(tx, scope, "inventory.variant-group.logistics.updated", groupId, {
    version: data.version,
  });
  return { ...summary(data), groupId, version: data.version };
}

/** Article unit edits and packaging metadata use the same project transaction. */
export async function assertLogisticsPackagesMatchUnits(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const row = await tx.inventoryArticleLogistics.findFirst({
    where: { ...project(scope), articleId },
    select: { packages: true },
  });
  const packages = packageRows.parse(row?.packages ?? []);
  if (packages.length)
    validatePackages(packages, await unitQuantities(tx, scope, articleId));
}
