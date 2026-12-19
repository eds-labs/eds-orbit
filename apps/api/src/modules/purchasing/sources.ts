import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { sourceDropshippingPolicy } from "../../../../../packages/schemas/src/purchasing-dropshipping.ts";
import type * as schemas from "../../../../../packages/schemas/src/purchasing.ts";
import {
  purchasingArticleReferences,
  purchasingPackagingUnits,
  requirePurchasableArticle,
} from "../inventory/contract.ts";
import { partnerIdentityProjection } from "../crm/contract.ts";
import { audit, DomainError } from "../../shared.ts";
import { effectiveDropshippingCountries } from "./dropshipping-policy.ts";
import { appendPrice } from "./prices.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

const supplierPolicyFields = {
  active: true,
  dropshipEnabled: true,
  dropshipCountries: true,
  version: true,
} as const;

type SupplierPolicy = {
  active: boolean;
  dropshipEnabled: boolean;
  dropshipCountries: string[];
  version: number;
};

async function supplier(
  tx: DbTx,
  scope: Scope,
  id: string,
  mustBeActive: boolean,
) {
  const row = await tx.purchasingSupplier.findFirst({
    where: { ...scopeWhere(scope), id },
    select: supplierPolicyFields,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (mustBeActive && !row.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);
  return row;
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
      return { row, article, packages: packaging.get(article.id) };
    }),
    total: await tx.purchasingSupplierSource.count({ where }),
    page,
    pageSize,
  };
}

function projection(
  row: Omit<
    schemas.SupplierSource,
    "article" | "packagingUnitCode" | "packagingUnit" | "dropshipping"
  > & {
    packagingUnitCode: string | null;
    dropshipEnabled: boolean;
    dropshipCountries: string[];
  },
  article: schemas.PurchasingArticle,
  policy: SupplierPolicy,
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
    dropshipEnabled,
    dropshipCountries,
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
    ...((dropshipEnabled || dropshipCountries.length > 0) && {
      dropshipping: {
        enabled: dropshipEnabled,
        countries: dropshipCountries,
        effectiveCountries: effectiveDropshippingCountries(row, policy),
        supplierVersion: policy.version,
      },
    }),
    active,
    preferred,
    version,
  };
}

function dropshippingFields(
  policy: z.output<typeof sourceDropshippingPolicy> | undefined,
  parent: SupplierPolicy,
) {
  if (!policy) return {};
  if (policy.enabled) {
    if (
      !parent.active ||
      !parent.dropshipEnabled ||
      !parent.dropshipCountries.length
    )
      throw new DomainError("SUPPLIER_DROPSHIPPING_NOT_APPROVED", 409);
    if (
      policy.countries.some(
        (country) => !parent.dropshipCountries.includes(country),
      )
    )
      throw new DomainError("SUPPLIER_DROPSHIPPING_COUNTRY_NOT_APPROVED", 422);
  }
  return {
    dropshipEnabled: policy.enabled,
    dropshipCountries: policy.countries,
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
  const policy = await supplier(tx, scope, supplierId, false);
  const page = await sourcesPage(tx, scope, { supplierId }, query);
  return {
    ...page,
    items: page.items.map(({ row, article, packages }) =>
      projection(row, article, policy, packages),
    ),
  };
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
  const supplierIds = [...new Set(page.items.map(({ row }) => row.supplierId))];
  const suppliers = supplierIds.length
    ? await tx.$queryRaw<
        (SupplierPolicy & {
          id: string;
          supplierName: string;
          supplierLeadTimeDays: number | null;
        })[]
      >`
        SELECT s.id, p.name AS "supplierName", s.active,
          s."defaultLeadTimeDays" AS "supplierLeadTimeDays",
          s."dropshipEnabled", s."dropshipCountries", s.version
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
    items: page.items.map(({ row, article, packages }) => {
      const policy = byId.get(row.supplierId);
      if (!policy) throw new DomainError("NOT_FOUND", 404);
      return {
        ...projection(row, article, policy, packages),
        supplierName: policy.supplierName,
        supplierActive: policy.active,
        supplierLeadTimeDays: policy.supplierLeadTimeDays,
      };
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

function normalizeSupplierSku(sku: string) {
  const normalized = sku.normalize("NFC").toLowerCase();
  if (normalized.length > 200)
    throw new DomainError("SUPPLIER_SKU_INVALID", 422);
  return normalized;
}

export async function registerArticleSource(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { initialPrice, preferred, ...input }: z.output<typeof schemas.createArticleSupplierSource>,
) {
  if (initialPrice) {
    const replay = await tx.purchasingSourcePrice.findFirst({
      where: { ...scopeWhere(scope), publicationRequestId: initialPrice.requestId },
      select: { sourceId: true },
    });
    if (replay) {
      const row = await tx.purchasingSupplierSource.findFirst({
        where: {
          ...scopeWhere(scope),
          id: replay.sourceId,
          supplierId,
          articleId: input.articleId,
          supplierSku: input.supplierSku,
        },
      });
      if (!row) throw new DomainError("PRICE_PUBLICATION_REQUEST_CONFLICT", 409);
      const [article] = await purchasingArticleReferences(tx, scope, [row.articleId]);
      if (!article) throw new DomainError("NOT_FOUND", 404);
      // The publication hash verifies the original request using the version
      // before its initial price was appended.
      await appendPrice(tx, scope, supplierId, row.id, {
        ...initialPrice,
        version: preferred ? 2 : 1,
      });
      const policy = await supplier(tx, scope, supplierId, false);
      const packaging = await sourcePackaging(tx, scope, row.articleId, row.packagingUnitCode, false);
      return projection(row, article, policy, packaging);
    }
  }

  let source = await registerSource(tx, scope, supplierId, input);
  if (preferred) {
    source = await updateSource(tx, scope, supplierId, source.id, {
      version: source.version,
      preference: { preferred: true, ...preferred },
    });
  }
  if (!initialPrice) return source;
  const price = await appendPrice(tx, scope, supplierId, source.id, {
    ...initialPrice,
    version: source.version,
  });
  return { ...source, version: price.sourceVersion };
}

export async function registerSource(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: z.output<typeof schemas.createSource>,
) {
  const { dropshipping, ...details } = input;
  const article = await requirePurchasableArticle(tx, scope, input.articleId);
  const policy = await supplier(tx, scope, supplierId, true);
  const dropship = dropshippingFields(dropshipping, policy);
  const supplierSkuNormalized = normalizeSupplierSku(input.supplierSku);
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
    data: {
      id: randomUUID(),
      ...where,
      ...details,
      ...dropship,
      supplierSkuNormalized,
    },
  });
  await audit(tx, scope, "purchasing.source.created", row.id, {
    supplierId,
    articleId: article.id,
    ...(dropshipping && { fields: ["dropshipping"] }),
  });
  return projection(row, article, policy, packaging);
}

export async function updateSource(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  id: string,
  input: z.output<typeof schemas.patchSource>,
) {
  const { version, preference, dropshipping, ...changes } = input;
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
  const enablingDropship = Boolean(dropshipping?.enabled);
  if ((settingPackaging || enablingDropship) && !nextActive)
    throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
  const eligibilityRequired =
    Boolean(changes.active && !row.active) ||
    Boolean(preference?.preferred) ||
    settingPackaging ||
    enablingDropship;
  const policy = await supplier(tx, scope, supplierId, eligibilityRequired);
  if (eligibilityRequired)
    await requirePurchasableArticle(tx, scope, article.id);
  const dropship = dropshippingFields(dropshipping, policy);
  const supplierSku = changes.supplierSku;
  const supplierSkuNormalized = supplierSku === undefined
    ? undefined
    : normalizeSupplierSku(supplierSku);
  if (supplierSkuNormalized !== undefined && supplierSkuNormalized !== row.supplierSkuNormalized &&
      await tx.purchasingSupplierSource.findFirst({
        where: { ...scopeWhere(scope), supplierId, supplierSkuNormalized },
        select: { id: true },
      })) throw new DomainError("SUPPLIER_SKU_CONFLICT", 409);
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
    data: {
      ...changes,
      ...(supplierSkuNormalized !== undefined && { supplierSkuNormalized }),
      ...dropship,
      preferred: nextPreferred,
      version: { increment: 1 },
    },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, scope, "purchasing.source.updated", id, {
    fields: [
      ...Object.keys(changes),
      ...(dropshipping ? ["dropshipping"] : []),
      ...(preference || row.preferred !== nextPreferred ? ["preferred"] : []),
    ],
  });
  return projection(
    {
      ...row,
      ...changes,
      ...dropship,
      active: nextActive,
      preferred: nextPreferred,
      version: row.version + 1,
    },
    article,
    policy,
    packaging,
  );
}
