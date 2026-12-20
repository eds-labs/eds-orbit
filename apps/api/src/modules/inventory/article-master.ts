import { stockTransitQuantity } from "./stock-transit-quantity.ts";
import type { z } from "zod";
import { articleEffectiveCategories, effectiveCategoriesForArticles } from "./variant-effective.ts";
import { groupAttributeQuality } from "./variant-attributes.ts";
import { type DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  articleMasterSummary,
  type ArticleMasterInput,
  type createTaxClassInput,
  lifecycleSchema,
  type patchTaxClassInput,
} from "./article-master-schemas.ts";
import {
  articleOperations,
  canTrackStock,
  canTransitionArticle,
  type InventoryLifecycle,
} from "./article-policy.ts";
import { effectiveArticleAttributes } from "./article-attributes.ts";
import { effectiveBaseUnit } from "./units.ts";
import { activeBundleVersion, bundleUsage } from "./bundles.ts";
import { provisionBuiltinTaxClasses } from "./tax-class-rates.ts";

export const articleMasterColumnsSelect = {
  articleType: true,
  lifecycle: true,
  salesEnabled: true,
  purchasingEnabled: true,
  stockMode: true,
  releasedAt: true,
  internalNote: true,
  releaseDate: true,
  discontinueDate: true,
  successorArticleId: true,
  originCountry: true,
  customsCode: true,
  customsSystem: true,
  condition: true,
  taxClassId: true,
} as const;
const selected = {
  ...articleMasterColumnsSelect,
  id: true,
  sku: true,
  name: true,
  unit: true,
  baseUnitCode: true,
  version: true,
} as const;
type Article = Prisma.InventoryArticleGetPayload<{ select: typeof selected }>;
type Master = Prisma.InventoryArticleGetPayload<{
  select: typeof articleMasterColumnsSelect;
}>;
const taxReference = {
  id: true,
  code: true,
  name: true,
  active: true,
} as const;
const taxSelect = { ...taxReference, version: true, pricePreviewTaxBasisPoints: true, managedKind: true } as const;
const successorReference = { id: true, sku: true, name: true } as const;
const scopeOf = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export function calendarDay(timezone: string, now = new Date()) {
  const part = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
  let entries: Intl.DateTimeFormatPart[];
  try {
    entries = part(timezone);
  } catch {
    entries = part("UTC");
  }
  const value = (type: string) =>
    entries.find((entry) => entry.type === type)?.value;
  return [value("year"), value("month"), value("day")].join("-");
}

export async function projectDay(tx: DbTx, scope: Scope) {
  const project = await tx.project.findFirst({
    where: { id: scope.projectId, workspaceId: scope.workspaceId },
    select: { timezone: true },
  });
  return calendarDay(project?.timezone ?? "UTC");
}

async function requireArticle(tx: DbTx, scope: Scope, id: string) {
  const article = await tx.inventoryArticle.findFirst({
    where: { ...scopeOf(scope), id },
    select: selected,
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  return article;
}

export function masterSummary(
  master: Omit<Master, "internalNote">,
  taxClass: Prisma.ErpTaxClassGetPayload<{
    select: typeof taxReference;
  }> | null,
  successor: Prisma.InventoryArticleGetPayload<{
    select: typeof successorReference;
  }> | null,
  projectDay: string,
) {
  return {
    articleType: master.articleType,
    lifecycle: master.lifecycle,
    salesEnabled: master.salesEnabled,
    purchasingEnabled: master.purchasingEnabled,
    stockMode: master.stockMode,
    successorArticleId: master.successorArticleId,
    taxClassId: master.taxClassId,
    originCountry: master.originCountry,
    customsCode: master.customsCode,
    customsSystem: master.customsSystem,
    condition: master.condition,
    releaseDate: master.releaseDate?.toISOString().slice(0, 10) ?? null,
    discontinueDate: master.discontinueDate?.toISOString().slice(0, 10) ?? null,
    releasedAt: master.releasedAt?.toISOString() ?? null,
    taxClass,
    successor,
    eligibility: articleOperations(master),
    projectDay,
  };
}

export async function masterDetails(tx: DbTx, scope: Scope, article: Master) {
  const where = scopeOf(scope);
  const [taxClass, successor, today] = await Promise.all([
    article.taxClassId
      ? tx.erpTaxClass.findFirst({
          where: { ...where, id: article.taxClassId },
          select: taxReference,
        })
      : null,
    article.successorArticleId
      ? tx.inventoryArticle.findFirst({
          where: { ...where, id: article.successorArticleId },
          select: successorReference,
        })
      : null,
    projectDay(tx, scope),
  ]);
  const { internalNote, ...summary } = article;
  return {
    ...masterSummary(summary, taxClass, successor, today),
    internalNote,
  };
}

export async function masterListSummaries(
  tx: DbTx,
  scope: Scope,
  ids: string[],
) {
  const { internalNote: _private, ...publicSelect } =
    articleMasterColumnsSelect;
  const where = scopeOf(scope);
  const rows = await tx.inventoryArticle.findMany({
    where: { ...where, id: { in: ids } },
    select: { id: true, ...publicSelect },
  });
  const distinct = (keys: (string | null)[]) => [
    ...new Set(keys.filter((value) => value !== null)),
  ];
  const [taxClasses, successors, today, variantMaster] = await Promise.all([
    tx.erpTaxClass.findMany({
      where: {
        ...where,
        id: { in: distinct(rows.map((row) => row.taxClassId)) },
      },
      select: taxReference,
    }),
    tx.inventoryArticle.findMany({
      where: {
        ...where,
        id: { in: distinct(rows.map((row) => row.successorArticleId)) },
      },
      select: successorReference,
    }),
    projectDay(tx, scope),
    tx.$queryRaw<{ articleId: string; originCountry: string | null; customsCode: string | null; customsSystem: string | null }[]>`
      SELECT "articleId","originCountry","customsCode","customsSystem" FROM "InventoryEffectiveArticleMaster"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
        AND "groupId" IS NOT NULL AND "articleId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    `,
  ]);
  const taxById = new Map(taxClasses.map((row) => [row.id, row]));
  const successorById = new Map(successors.map((row) => [row.id, row]));
  const effective = new Map(variantMaster.map(({ articleId, ...row }) => [articleId, row]));
  return new Map(
    rows.map(({ id, ...row }) => [
      id,
      articleMasterSummary.parse(
        masterSummary(
          { ...row, ...effective.get(id) },
          taxById.get(row.taxClassId ?? "") ?? null,
          successorById.get(row.successorArticleId ?? "") ?? null,
          today,
        ),
      ),
    ]),
  );
}

export const masterDefaults = {
  articleType: "stock",
  stockMode: "tracked",
  salesEnabled: true,
  purchasingEnabled: true,
  condition: "unknown",
} as const;

export async function articleImpact(tx: DbTx, scope: Scope, articleId: string) {
  const [result] = await tx.$queryRaw<
    {
      positions: number;
      nonzeroPositions: number;
      reservations: number;
      openOrders: number;
      pendingAcceptedOffers: number;
      pendingDeliveries: number;
      shipments: number;
      documentReferences: number;
      physicalLines: number;
      variantMembership: boolean;
    }[]
  >`
    WITH positions AS (
      SELECT id, "onHand", "inspectionOnHand", reserved
        FROM "FinanceStockItem"
       WHERE "workspaceId" = ${scope.workspaceId}::uuid
         AND "projectId" = ${scope.projectId}::uuid AND "articleId" = ${articleId}::uuid
    ), lines AS (
      SELECT id, "orderId", ("itemId" IS NOT NULL OR "setVersionId" IS NOT NULL) AS physical,
        quantity > delivered + canceled AS outstanding
        FROM "FinanceSaleLine"
       WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
         AND ("articleId" = ${articleId}::uuid OR "itemId" IN (SELECT id FROM positions)
           OR "setSnapshot"->'components' @> jsonb_build_array(jsonb_build_object('articleId', ${articleId}::text)))
    ), deliveries AS (
      SELECT d.id FROM "FinanceDelivery" d
       WHERE d."workspaceId" = ${scope.workspaceId}::uuid AND d."projectId" = ${scope.projectId}::uuid
         AND d."orderId" IN (SELECT "orderId" FROM lines)
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.lines)='array' THEN d.lines ELSE '[]'::jsonb END) AS entry WHERE lower(entry->>'lineId') IN (SELECT id::text FROM lines))
    ), shipments AS (
      SELECT s.id,s.status FROM "FinanceShipment" s
       WHERE s."workspaceId" = ${scope.workspaceId}::uuid AND s."projectId" = ${scope.projectId}::uuid
         AND s."deliveryId" IN (SELECT id FROM deliveries)
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.lines)='array' THEN s.lines ELSE '[]'::jsonb END) AS entry WHERE lower(entry->>'lineId') IN (SELECT id::text FROM lines))
    ), offers AS (
      SELECT o.id,
         o."acceptedAt" IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM "FinanceSaleOrder" placed
            WHERE (placed."workspaceId", placed."projectId", placed."offerId") =
                  (o."workspaceId", o."projectId", o.id)
         ) AS awaiting_order
       FROM "FinanceSaleOffer" o
       WHERE o."workspaceId" = ${scope.workspaceId}::uuid AND o."projectId" = ${scope.projectId}::uuid
         AND (EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.snapshot->'lines')='array' THEN o.snapshot->'lines' ELSE '[]'::jsonb END) AS entry
           WHERE lower(entry->>'articleId') = lower(${articleId}::text) OR lower(entry->>'itemId') IN (SELECT id::text FROM positions))
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(o."setSnapshots", '[]'::jsonb)) ss
              WHERE ss->'components' @> jsonb_build_array(jsonb_build_object('articleId', ${articleId}::text))))
    )
    SELECT
      (SELECT count(*)::int FROM positions) AS positions,
      (SELECT count(*)::int FROM positions
         WHERE "onHand" <> 0 OR "inspectionOnHand" <> 0) AS "nonzeroPositions",
      (SELECT count(*)::int FROM positions WHERE reserved <> 0) AS reservations,
      (SELECT count(DISTINCT "orderId")::int FROM lines WHERE outstanding) AS "openOrders",
      (SELECT count(*)::int FROM offers WHERE awaiting_order) AS "pendingAcceptedOffers",
      (SELECT count(DISTINCT "orderId")::int FROM lines WHERE outstanding AND physical) AS "pendingDeliveries",
      (SELECT count(*)::int FROM shipments WHERE status <> 'delivered') AS shipments,
      ((SELECT count(*) FROM lines) + (SELECT count(*) FROM deliveries) + (SELECT count(*) FROM shipments)
        + (SELECT count(*) FROM offers)
        + (SELECT count(*) FROM "FinanceIssuedInvoice"
            WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
              AND "deliveryId" IN (SELECT id FROM deliveries)))::int AS "documentReferences",
      (SELECT count(*)::int FROM lines WHERE physical) AS "physicalLines",
      EXISTS (SELECT 1 FROM "InventoryVariant"
        WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
          AND "articleId" = ${articleId}::uuid) AS "variantMembership"
  `;
  return result!;
}

async function validateSuccessor(
  tx: DbTx,
  scope: Scope,
  successor: string,
  current?: string,
) {
  if (successor === current)
    throw new DomainError("ARTICLE_SUCCESSOR_CYCLE", 409);
  await requireArticle(tx, scope, successor);
  if (!current) return;
  const [row] = await tx.$queryRaw<{ cyclic: boolean }[]>`
    WITH RECURSIVE chain(id) AS (
      SELECT ${successor}::uuid
      UNION
      SELECT a."successorArticleId" FROM "InventoryArticle" a
      JOIN chain ON chain.id = a.id
      WHERE a."workspaceId" = ${scope.workspaceId}::uuid AND a."projectId" = ${scope.projectId}::uuid
        AND a."successorArticleId" IS NOT NULL
    )
    SELECT EXISTS (SELECT 1 FROM chain WHERE id = ${current}::uuid) AS cyclic
  `;
  if (row?.cyclic) throw new DomainError("ARTICLE_SUCCESSOR_CYCLE", 409);
}

export async function masterWrite(
  tx: DbTx,
  scope: Scope,
  raw: ArticleMasterInput,
  current?: Master & { id: string },
) {
  const { releaseDate, discontinueDate, ...fields } = raw;
  const articleType =
    raw.articleType ?? current?.articleType ?? masterDefaults.articleType;
  if (
    current &&
    articleType !== current.articleType &&
    [articleType, current.articleType].includes("bundle")
  )
    throw new DomainError("INVENTORY_BUNDLE_TYPE_IMMUTABLE", 409);
  const virtual = articleType === "service" || articleType === "bundle";
  const stockMode =
    raw.stockMode ??
    (virtual ? "none" : (current?.stockMode ?? masterDefaults.stockMode));
  if (virtual && stockMode !== "none")
    throw new DomainError("ARTICLE_TYPE_STOCK_MODE", 409);
  if (articleType === "bundle" && raw.purchasingEnabled === true)
    throw new DomainError("INVENTORY_BUNDLE_PURCHASING_DISABLED", 409);
  const release =
    releaseDate === undefined
      ? current?.releaseDate?.toISOString().slice(0, 10)
      : releaseDate;
  const end =
    discontinueDate === undefined
      ? current?.discontinueDate?.toISOString().slice(0, 10)
      : discontinueDate;
  if (release && end && release > end)
    throw new DomainError("ARTICLE_MASTER_DATE_ORDER", 400);
  const customs =
    raw.customsCode === undefined ? current?.customsCode : raw.customsCode;
  const system =
    raw.customsSystem === undefined
      ? current?.customsSystem
      : raw.customsSystem;
  if (system && !customs)
    throw new DomainError("ARTICLE_CUSTOMS_CODE_REQUIRED", 400);
  if (raw.taxClassId && raw.taxClassId !== current?.taxClassId) {
    const taxClass = await tx.erpTaxClass.findFirst({
      where: { ...scopeOf(scope), id: raw.taxClassId },
      select: { active: true },
    });
    if (!taxClass) throw new DomainError("NOT_FOUND", 404);
    if (!taxClass.active)
      throw new DomainError("ARTICLE_TAX_CLASS_INACTIVE", 409);
  }
  if (
    raw.successorArticleId &&
    raw.successorArticleId !== current?.successorArticleId
  )
    await validateSuccessor(tx, scope, raw.successorArticleId, current?.id);
  if (
    current &&
    (articleType !== current.articleType || stockMode !== current.stockMode)
  ) {
    if (await stockTransitQuantity(tx, scope, current.id))
      throw new DomainError("STOCK_TRANSFER_IN_TRANSIT", 409);
    const impact = await articleImpact(tx, scope, current.id);
    if (canTrackStock(current)) {
      const links = await bundleUsage(tx, scope, current.id);
      if (links.items.some((set) => set.lifecycle !== "archived"))
        throw new DomainError("INVENTORY_BOM_COMPONENT_IN_USE", 409);
    }
    if (
      impact.nonzeroPositions ||
      impact.reservations ||
      impact.openOrders ||
      impact.pendingAcceptedOffers ||
      impact.pendingDeliveries ||
      impact.shipments ||
      (canTrackStock(current) && stockMode === "none" && impact.physicalLines)
    ) {
      throw new DomainError("ARTICLE_STOCK_MODE_IN_USE", 409);
    }
  }
  return {
    ...(current ? {} : masterDefaults),
    ...fields,
    ...(raw.articleType === undefined && current ? {} : { articleType }),
    ...(articleType === "bundle" ? { purchasingEnabled: false } : {}),
    ...(raw.stockMode === undefined && !virtual && current
      ? {}
      : { stockMode }),
    ...(releaseDate === undefined
      ? {}
      : { releaseDate: releaseDate === null ? null : new Date(releaseDate) }),
    ...(discontinueDate === undefined
      ? {}
      : {
          discontinueDate:
            discontinueDate === null ? null : new Date(discontinueDate),
        }),
  };
}

export async function qualityForArticles(
  tx: DbTx,
  scope: Scope,
  ids: string[],
) {
  if (!ids.length)
    return new Map<string, "complete" | "incomplete" | "conflict">();
  const where = { ...scopeOf(scope), articleId: { in: ids } };
  const [classifications, memberships, withValues, rules] = await Promise.all([
    effectiveCategoriesForArticles(tx, scope, ids),
    tx.inventoryVariant.findMany({ where, select: { articleId: true, groupId: true } }),
    tx.inventoryArticleAttribute.findMany({ where, select: { articleId: true }, distinct: ["articleId"] }),
    tx.inventoryCategoryAttribute.count({ where: scopeOf(scope) }),
  ]);
  const groupFor = new Map(memberships.map(({ articleId, groupId }) => [articleId, groupId]));
  const groupedQuality = new Map<string, Awaited<ReturnType<typeof groupAttributeQuality>>>();
  for (const groupId of new Set(groupFor.values()))
    groupedQuality.set(groupId, await groupAttributeQuality(tx, scope, groupId));
  const valued = new Set(withValues.map(({ articleId }) => articleId));
  const result = new Map<string, "complete" | "incomplete" | "conflict">();
  for (const id of ids) {
    const groupId = groupFor.get(id);
    if (groupId) {
      const states = [...(groupedQuality.get(groupId)?.get(id)?.states.values() ?? [])];
      result.set(id, states.some((row) => row.conflict || (row.issue && row.issue !== "missing-required")) ? "conflict" :
        states.some((row) => row.issue === "missing-required") ? "incomplete" : "complete");
      continue;
    }
    const membership = classifications.get(id)!;
    if (!valued.has(id) && (!rules || !membership.categoryIds.length)) {
      result.set(id, "complete");
      continue;
    }
    const effective = await effectiveArticleAttributes(tx, scope, id, membership.categoryIds, membership.primaryCategoryId);
    result.set(id, effective.quality);
  }
  return result;
}

async function activationBlockers(tx: DbTx, scope: Scope, article: Article) {
  const blockers: string[] = [];
  if (
    !article.sku.trim() ||
    !article.name.trim() ||
    !effectiveBaseUnit(article)
  )
    blockers.push("ARTICLE_ACTIVATION_MASTER");
  if (
    article.articleType === "bundle" &&
    !(await activeBundleVersion(tx, scope, article.id))
  )
    blockers.push("INVENTORY_BOM_NO_ACTIVE_VERSION");
  const membership = await articleEffectiveCategories(tx, scope, article.id);
  const { items } = await effectiveArticleAttributes(
    tx,
    scope,
    article.id,
    membership.categoryIds,
    membership.primaryCategoryId,
  );
  if (
    items.some(
      (item) => item.required && (item.issue !== null || item.conflict),
    ) ||
    items.some((item) => item.value !== null && item.issue !== null)
  )
    blockers.push("ARTICLE_ACTIVATION_QUALITY");
  return blockers;
}

export async function activateNewArticle(tx: DbTx, scope: Scope, id: string) {
  const article = await requireArticle(tx, scope, id);
  const [blocker] = await activationBlockers(tx, scope, article);
  if (blocker) throw new DomainError(blocker, 409);
  return tx.inventoryArticle.update({
    where: { id },
    data: { lifecycle: "active", releasedAt: new Date() },
  });
}

export async function articleLifecycleImpact(
  tx: DbTx,
  scope: Scope,
  id: string,
  target: InventoryLifecycle,
) {
  const article = await requireArticle(tx, scope, id);
  const current = lifecycleSchema.parse(article.lifecycle);
  const { physicalLines: _, ...impact } = await articleImpact(tx, scope, id);
  const blockers: string[] = [];
  if (!canTransitionArticle(current, target))
    blockers.push("ARTICLE_LIFECYCLE_TRANSITION");
  if (
    target === "archived" &&
    (impact.nonzeroPositions ||
      impact.reservations ||
      impact.openOrders ||
      impact.pendingAcceptedOffers ||
      impact.pendingDeliveries ||
      impact.shipments)
  )
    blockers.push("ARTICLE_LIFECYCLE_IMPACT");
  if (["inactive", "archived"].includes(target) && canTrackStock(article)) {
    if (await stockTransitQuantity(tx, scope, id))
      blockers.push("STOCK_TRANSFER_IN_TRANSIT");
    const links = await bundleUsage(tx, scope, id);
    if (links.items.some((set) => set.lifecycle !== "archived"))
      blockers.push("INVENTORY_BOM_COMPONENT_IN_USE");
  }
  if (target === "active")
    blockers.push(...(await activationBlockers(tx, scope, article)));
  return {
    current,
    target,
    version: article.version,
    allowed: !blockers.length,
    blockers,
    impact,
  };
}

export async function updateArticleLifecycle(
  tx: DbTx,
  scope: Scope,
  id: string,
  version: number,
  target: InventoryLifecycle,
) {
  const article = await requireArticle(tx, scope, id);
  if (article.version !== version)
    throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  const { current, blockers } = await articleLifecycleImpact(
    tx,
    scope,
    id,
    target,
  );
  if (blockers[0]) throw new DomainError(blockers[0], 409);
  const { count } = await tx.inventoryArticle.updateMany({
    where: { ...scopeOf(scope), id, version },
    data: {
      lifecycle: target,
      ...(target === "active" ? { releasedAt: new Date() } : {}),
      version: { increment: 1 },
    },
  });
  if (!count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  await audit(tx, scope, "inventory.article.lifecycle_changed", id, {
    from: current,
    to: target,
  });
}

export async function listTaxClasses(tx: DbTx, scope: Scope) {
  await provisionBuiltinTaxClasses(tx, scope);
  return {
    items: await tx.erpTaxClass.findMany({
      where: scopeOf(scope),
      select: taxSelect,
      orderBy: [{ code: "asc" }, { id: "asc" }],
    }),
  };
}

export async function addTaxClass(
  tx: DbTx,
  scope: Scope,
  input: z.output<typeof createTaxClassInput>,
) {
  if (/^ORBIT-(STANDARD|REDUCED)(-|$)/.test(input.code))
    throw new DomainError("ERP_TAX_CLASS_CODE_CONFLICT", 409);
  const exists = await tx.erpTaxClass.count({
    where: { ...scopeOf(scope), code: input.code },
  });
  if (exists) throw new DomainError("ERP_TAX_CLASS_CODE_CONFLICT", 409);
  const saved = await tx.erpTaxClass.create({
    data: { ...ids(scope), ...input },
    select: taxSelect,
  });
  await audit(tx, scope, "erp.tax_class.created", saved.id);
  return saved;
}

export async function patchTaxClass(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof patchTaxClassInput>,
) {
  const { version, ...changes } = input;
  const where = { ...scopeOf(scope), id };
  const existing = await tx.erpTaxClass.findFirst({
    where,
    select: { version: true, managedKind: true },
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  if (changes.active === false && existing.managedKind)
    throw new DomainError("ERP_TAX_CLASS_BUILTIN_REQUIRED", 409);
  if (existing.version !== version)
    throw new DomainError("ERP_TAX_CLASS_VERSION_CONFLICT", 409);
  const { count } = await tx.erpTaxClass.updateMany({
    where: { ...where, version },
    data: { ...changes, updatedAt: new Date(), version: { increment: 1 } },
  });
  if (!count) throw new DomainError("ERP_TAX_CLASS_VERSION_CONFLICT", 409);
  await audit(tx, scope, "erp.tax_class.updated", id);
  return tx.erpTaxClass.findFirstOrThrow({ where, select: taxSelect });
}
