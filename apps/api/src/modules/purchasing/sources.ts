import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type * as schemas from "../../../../../packages/schemas/src/purchasing.ts";
import {
  purchasingArticleReferences,
  purchasingPackagingUnits,
  requirePurchasableArticle,
} from "../inventory/contract.ts";
import { partnerIdentityProjection } from "../crm/contract.ts";
import { audit, DomainError } from "../../shared.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

async function supplier(
  tx: DbTx,
  scope: Scope,
  id: string,
  mustBeActive: boolean,
) {
  const row = await tx.purchasingSupplier.findFirst({
    where: { ...scopeWhere(scope), id },
    select: { active: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (mustBeActive && !row.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);
}

async function sourcesPage(
  tx: DbTx,
  scope: Scope,
  filter: { supplierId: string } | { articleId: string },
  { page, pageSize }: z.output<typeof schemas.sourceQuery>,
) {
  const where = { ...scopeWhere(scope), ...filter };
  const rows = await tx.purchasingSupplierSource.findMany({
    where,
    orderBy: [{ supplierSkuNormalized: "asc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  const articles = await purchasingArticleReferences(tx, scope, [
    ...new Set(rows.map(({ articleId }) => articleId)),
  ]);
  const byId = new Map(articles.map((article) => [article.id, article]));
  const packaging = await purchasingPackagingUnits(
    tx,
    scope,
    rows
      .filter(({ packagingUnitCode }) => packagingUnitCode)
      .map(({ articleId }) => articleId),
  );
  return {
    items: rows.map((row) => {
      const article = byId.get(row.articleId);
      if (!article) throw new DomainError("NOT_FOUND", 404);
      return projection(row, article, packaging.get(article.id));
    }),
    total: await tx.purchasingSupplierSource.count({ where }),
    page,
    pageSize,
  };
}

function projection(
  row: Omit<
    schemas.SupplierSource,
    "article" | "packagingUnitCode" | "packagingUnit"
  > & {
    packagingUnitCode: string | null;
  },
  article: schemas.PurchasingArticle,
  packages: readonly schemas.SourcePackagingUnit[] = [],
): schemas.SupplierSource {
  const {
    id,
    supplierId,
    supplierSku,
    supplierLabel,
    leadTimeDays,
    productUrl,
    packagingUnitCode,
    active,
    preferred,
    version,
  } = row;
  return {
    id,
    supplierId,
    article,
    supplierSku,
    supplierLabel,
    leadTimeDays,
    productUrl,
    ...(packagingUnitCode && {
      packagingUnitCode,
      packagingUnit:
        packages.find(({ unitCode }) => unitCode === packagingUnitCode) ?? null,
    }),
    active,
    preferred,
    version,
  };
}

export async function getArticlePackagingOptions(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  await requirePurchasableArticle(tx, scope, articleId);
  const packages = await purchasingPackagingUnits(tx, scope, [articleId]);
  return { items: packages.get(articleId) ?? [] };
}

async function sourcePackaging(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  code: string | null | undefined,
  mustResolve: boolean,
) {
  if (!code) return [];
  const packages =
    (await purchasingPackagingUnits(tx, scope, [articleId])).get(articleId) ??
    [];
  if (mustResolve && !packages.some(({ unitCode }) => unitCode === code))
    throw new DomainError("SUPPLIER_PACKAGING_UNIT_UNAVAILABLE", 422);
  return packages;
}

export async function listSupplierSources(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  query: z.output<typeof schemas.sourceQuery>,
) {
  await supplier(tx, scope, supplierId, false);
  return sourcesPage(tx, scope, { supplierId }, query);
}

export async function listArticleSources(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  query: z.output<typeof schemas.sourceQuery>,
) {
  if (!(await purchasingArticleReferences(tx, scope, [articleId])).length)
    throw new DomainError("NOT_FOUND", 404);
  const page = await sourcesPage(tx, scope, { articleId }, query);
  const supplierIds = [
    ...new Set(page.items.map(({ supplierId }) => supplierId)),
  ];
  const suppliers = supplierIds.length
    ? await tx.$queryRaw<
        {
          id: string;
          supplierName: string;
          supplierActive: boolean;
          supplierLeadTimeDays: number | null;
        }[]
      >`
        SELECT s.id, p.name AS "supplierName", s.active AS "supplierActive",
          s."defaultLeadTimeDays" AS "supplierLeadTimeDays"
        FROM "PurchasingSupplier" s
        JOIN (${partnerIdentityProjection(scope)}) p ON p.id = s."partnerId"
        WHERE s."workspaceId" = ${scope.workspaceId}::uuid
          AND s."projectId" = ${scope.projectId}::uuid
          AND s.id IN (${Prisma.join(supplierIds.map((id) => Prisma.sql`${id}::uuid`))})
      `
    : [];
  const byId = new Map(suppliers.map(({ id, ...supplier }) => [id, supplier]));
  return {
    ...page,
    items: page.items.map((row) => {
      const supplier = byId.get(row.supplierId);
      if (!supplier) throw new DomainError("NOT_FOUND", 404);
      return { ...row, ...supplier };
    }),
    preferredSourceId: await preferredId(tx, scope, articleId),
  };
}

async function preferredId(tx: DbTx, scope: Scope, articleId: string) {
  const row = await tx.purchasingSupplierSource.findFirst({
    where: { ...scopeWhere(scope), articleId, preferred: true },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function registerSource(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: z.output<typeof schemas.createSource>,
) {
  const article = await requirePurchasableArticle(tx, scope, input.articleId);
  await supplier(tx, scope, supplierId, true);
  const supplierSkuNormalized = input.supplierSku
    .normalize("NFC")
    .toLowerCase();
  if (supplierSkuNormalized.length > 200)
    throw new DomainError("SUPPLIER_SKU_INVALID", 422);
  const where = { ...scopeWhere(scope), supplierId };
  if (
    await tx.purchasingSupplierSource.findFirst({
      where: { ...where, articleId: input.articleId },
      select: { id: true },
    })
  )
    throw new DomainError("SUPPLIER_ARTICLE_ALREADY_LINKED", 409);
  if (
    await tx.purchasingSupplierSource.findFirst({
      where: { ...where, supplierSkuNormalized },
      select: { id: true },
    })
  )
    throw new DomainError("SUPPLIER_SKU_CONFLICT", 409);
  const packaging = await sourcePackaging(
    tx,
    scope,
    article.id,
    input.packagingUnitCode,
    true,
  );
  const row = await tx.purchasingSupplierSource.create({
    data: { id: randomUUID(), ...where, ...input, supplierSkuNormalized },
  });
  await audit(tx, scope, "purchasing.source.created", row.id, {
    supplierId,
    articleId: article.id,
  });
  return projection(row, article, packaging);
}

export async function updateSource(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  id: string,
  input: z.output<typeof schemas.patchSource>,
) {
  const { version, preference, ...changes } = input;
  const where = { ...scopeWhere(scope), supplierId, id };
  const row = await tx.purchasingSupplierSource.findFirst({ where });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const [article] = await purchasingArticleReferences(tx, scope, [
    row.articleId,
  ]);
  if (!article) throw new DomainError("NOT_FOUND", 404);
  if (row.version !== version) throw new DomainError("VERSION_CONFLICT", 409);
  const nextActive = changes.active ?? row.active;
  const nextPreferred = nextActive && (preference?.preferred ?? row.preferred);
  const settingPackaging = Boolean(changes.packagingUnitCode);
  if (settingPackaging && !nextActive)
    throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
  if (
    (changes.active && !row.active) ||
    preference?.preferred ||
    settingPackaging
  ) {
    await supplier(tx, scope, supplierId, true);
    await requirePurchasableArticle(tx, scope, article.id);
  }
  if (preference?.preferred) {
    if (!nextActive) throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
    const previous = await preferredId(tx, scope, row.articleId);
    if (previous !== preference.expectedPreferredId)
      throw new DomainError("SOURCE_PREFERENCE_CONFLICT", 409);
    if (previous && previous !== row.id) {
      await tx.purchasingSupplierSource.updateMany({
        where: {
          ...scopeWhere(scope),
          id: previous,
          articleId: article.id,
          preferred: true,
        },
        data: { preferred: false, version: { increment: 1 } },
      });
      await audit(
        tx,
        scope,
        "purchasing.source.preference_replaced",
        previous,
        { articleId: article.id },
      );
    }
  }
  const packaging = await sourcePackaging(
    tx,
    scope,
    article.id,
    changes.packagingUnitCode === undefined
      ? row.packagingUnitCode
      : changes.packagingUnitCode,
    settingPackaging,
  );
  const result = await tx.purchasingSupplierSource.updateMany({
    where: { ...where, version },
    data: { ...changes, preferred: nextPreferred, version: { increment: 1 } },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, scope, "purchasing.source.updated", id, {
    fields: [
      ...Object.keys(changes),
      ...(preference || row.preferred !== nextPreferred ? ["preferred"] : []),
    ],
  });
  return projection(
    {
      ...row,
      ...changes,
      active: nextActive,
      preferred: nextPreferred,
      version: row.version + 1,
    },
    article,
    packaging,
  );
}
