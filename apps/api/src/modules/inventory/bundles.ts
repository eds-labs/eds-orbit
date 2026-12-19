import { z } from "zod";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  bomDraft,
  bomUsageView,
  BomView,
  SetComposition,
  SetSnapshot,
} from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { audit, DomainError } from "../../shared.ts";
import { publishEvent } from "../../platform/events/events.ts";
import { requireInventoryAccess } from "./service.ts";
import { projectDay, qualityForArticles } from "./article-master.ts";
import { articleOperations } from "./article-policy.ts";
import { convertArticleQuantity, effectiveBaseUnit } from "./units.ts";

type Draft = z.infer<typeof bomDraft>;
type Article = Prisma.InventoryArticleGetPayload<{
  select: typeof articleFields;
}>;
type Component = Prisma.InventorySetComponentGetPayload<object>;
type Version = Prisma.InventorySetVersionGetPayload<object>;
type StockEvaluation = NonNullable<
  BomView["availability"]
>["components"][number];
const articleFields = {
  id: true,
  sku: true,
  name: true,
  articleType: true,
  stockMode: true,
  lifecycle: true,
  purchasingEnabled: true,
  salesEnabled: true,
  taxClassId: true,
  baseUnitCode: true,
  unit: true,
} as const;
const whereScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const dayIso = (value: Date | null) =>
  value?.toISOString().slice(0, 10) ?? null;

function fail(code: string, status = 409): never {
  throw new DomainError(code, status);
}

async function bundleArticle(tx: DbTx, scope: Scope, id: string) {
  const article = await tx.inventoryArticle.findFirst({
    where: { ...whereScope(scope), id },
    select: articleFields,
  });
  if (!article || article.articleType !== "bundle") fail("NOT_FOUND", 404);
  return article;
}

function effectiveVersion(versions: Version[], day: string) {
  const latest = versions.find(
    (version) => version.validFrom && dayIso(version.validFrom)! <= day,
  );
  return latest && (!latest.validUntil || dayIso(latest.validUntil)! >= day)
    ? latest
    : undefined;
}

async function versionsFor(tx: DbTx, scope: Scope, articleId: string) {
  return tx.inventorySetVersion.findMany({
    where: { ...whereScope(scope), articleId },
    orderBy: { version: "desc" },
  });
}

export async function activeBundleVersion(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  return bundleVersionOn(tx, scope, articleId, await projectDay(tx, scope));
}

async function bundleVersionOn(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  day: string,
) {
  const latest = await tx.inventorySetVersion.findFirst({
    where: {
      ...whereScope(scope),
      articleId,
      validFrom: { lte: new Date(day) },
    },
    orderBy: { version: "desc" },
  });
  return latest ? effectiveVersion([latest], day) : undefined;
}

async function componentsFor(tx: DbTx, scope: Scope, versionIds: string[]) {
  return tx.inventorySetComponent.findMany({
    where: { ...whereScope(scope), versionId: { in: versionIds } },
    orderBy: { sortOrder: "asc" },
  });
}

async function componentArticles(tx: DbTx, scope: Scope, ids: string[]) {
  const rows = await tx.inventoryArticle.findMany({
    where: { ...whereScope(scope), id: { in: ids } },
    select: articleFields,
  });
  return new Map(rows.map((article) => [article.id, article]));
}

function operationalComponent(article: Article | undefined) {
  if (!article) return fail("INVENTORY_BOM_COMPONENT_NOT_FOUND", 404);
  if (articleOperations(article).stock)
    return fail("INVENTORY_BOM_COMPONENT_INELIGIBLE");
  return article;
}

async function normalizeComponent(
  tx: DbTx,
  scope: Scope,
  article: Article,
  entry: Draft["components"][number],
) {
  const baseUnitCode = effectiveBaseUnit(article);
  if (!baseUnitCode) fail("INVENTORY_BOM_COMPONENT_UNIT");
  const result = await convertArticleQuantity(tx, scope, article, {
    from: entry.unitCode,
    to: baseUnitCode,
    quantity: entry.quantity,
  });
  const count = BigInt(result.numerator);
  if (result.denominator !== "1" || count < 1n || count > 2_147_483_647n)
    fail("INVENTORY_BOM_COMPONENT_QUANTITY", 422);
  return { baseUnitCode, quantityPerSet: Number(count) };
}

export async function saveBomDraft(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: Draft,
) {
  const article = await bundleArticle(tx, scope, articleId);
  if (article.lifecycle === "archived") fail("INVENTORY_BOM_ARCHIVED");
  const where = { ...whereScope(scope), articleId };
  const versions = await versionsFor(tx, scope, articleId);
  const draft = versions.find((version) => version.activatedAt === null);
  if (draft?.revision !== input.version)
    fail("INVENTORY_BOM_REVISION_CONFLICT");
  const components = input.components.map((entry) => ({
    ...entry,
    articleId: entry.articleId.toLowerCase(),
    id: entry.id?.toLowerCase(),
  }));
  const keys = components.map((entry) => entry.articleId);
  if (keys.includes(articleId)) fail("INVENTORY_BOM_SELF_REFERENCE", 422);
  if (new Set(keys).size !== keys.length)
    fail("INVENTORY_BOM_DUPLICATE_COMPONENT", 422);
  const articles = await componentArticles(tx, scope, keys);
  const current = draft ? await componentsFor(tx, scope, [draft.id]) : [];
  const currentByArticle = new Map(
    current.map((row) => [row.articleId, row.id]),
  );
  const rows = await Promise.all(
    components.map(async (entry, sortOrder) => {
      const article = operationalComponent(articles.get(entry.articleId));
      const currentId = currentByArticle.get(entry.articleId);
      if (entry.id && entry.id !== currentId)
        fail("INVENTORY_BOM_POSITION_CONFLICT");
      return {
        ...ids(scope),
        ...(currentId ? { id: currentId } : {}),
        setArticleId: articleId,
        articleId: entry.articleId,
        quantity: entry.quantity,
        unitCode: entry.unitCode,
        note: entry.note,
        sortOrder,
        ...(await normalizeComponent(tx, scope, article, entry)),
      };
    }),
  );
  const definition =
    (await tx.inventorySetDefinition.findFirst({ where })) ??
    (await tx.inventorySetDefinition.create({
      data: { ...ids(scope), articleId, createdBy: scope.userId },
    }));
  const changes = {
    description: input.description,
    validUntil: input.validUntil ? new Date(input.validUntil) : null,
    updatedAt: new Date(),
    updatedBy: scope.userId,
  };
  const version = draft
    ? await tx.inventorySetVersion.update({
        where: { id: draft.id },
        data: { ...changes, revision: { increment: 1 } },
      })
    : await tx.inventorySetVersion.create({
        data: {
          ...ids(scope),
          articleId,
          definitionId: definition.id,
          version: (versions[0]?.version ?? 0) + 1,
          revision: (versions[0]?.revision ?? 0) + 1,
          createdBy: scope.userId,
          ...changes,
        },
      });
  if (draft)
    await tx.inventorySetComponent.deleteMany({
      where: { ...whereScope(scope), versionId: draft.id },
    });
  await tx.inventorySetComponent.createMany({
    data: rows.map((row) => ({ ...row, versionId: version.id })),
  });
  await audit(tx, scope, "inventory.bundle.draft_saved", articleId, {
    version: version.version,
    revision: version.revision,
  });
  return readBom(tx, scope, articleId);
}

export async function activateBom(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  revision: number,
) {
  const article = await bundleArticle(tx, scope, articleId);
  if (article.lifecycle === "archived") fail("INVENTORY_BOM_ARCHIVED");
  const versions = await versionsFor(tx, scope, articleId);
  const draft = versions.find((version) => version.activatedAt === null);
  if (!draft && versions[0]?.activatedAt && versions[0].revision === revision)
    return readBom(tx, scope, articleId);
  if (!draft || draft.revision !== revision)
    fail("INVENTORY_BOM_REVISION_CONFLICT");
  const today = await projectDay(tx, scope);
  if (draft.validUntil && dayIso(draft.validUntil)! < today)
    fail("INVENTORY_BOM_EXPIRED", 422);
  const components = await componentsFor(tx, scope, [draft.id]);
  const articles = await componentArticles(
    tx,
    scope,
    components.map((entry) => entry.articleId),
  );
  for (const component of components) {
    const current = operationalComponent(articles.get(component.articleId));
    const normalized = await normalizeComponent(tx, scope, current, component);
    if (
      normalized.baseUnitCode !== component.baseUnitCode ||
      normalized.quantityPerSet !== component.quantityPerSet
    )
      fail("INVENTORY_BOM_UNIT_CHANGED");
  }
  await tx.inventorySetVersion.update({
    where: { id: draft.id },
    data: {
      validFrom: new Date(today),
      activatedAt: new Date(),
      activatedBy: scope.userId,
      updatedAt: new Date(),
      updatedBy: scope.userId,
    },
  });
  await audit(tx, scope, "inventory.bundle.activated", articleId, {
    version: draft.version,
    versionId: draft.id,
  });
  await publishEvent(tx, scope, {
    type: "inventory.bundle.version_activated",
    origin: "inventory",
    actor: { kind: "user", id: scope.userId },
    subject: { type: "inventory.article", id: articleId },
    data: { versionId: draft.id },
  });
  return readBom(tx, scope, articleId);
}

async function stockAt(
  tx: DbTx,
  scope: Scope,
  versionId: string,
  location: string,
) {
  return tx.$queryRaw<StockEvaluation[]>`
    SELECT * FROM inventory_set_stock(${scope.workspaceId}::uuid,${scope.projectId}::uuid,${versionId}::uuid,${location})
  `;
}

function componentView(row: Component, article: Article) {
  return {
    id: row.id,
    articleId: row.articleId,
    sku: article.sku,
    name: article.name,
    quantity: row.quantity,
    unitCode: row.unitCode,
    note: row.note,
    baseUnitCode: row.baseUnitCode,
    quantityPerSet: row.quantityPerSet,
  };
}

export async function readBom(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  requestedLocation?: string,
): Promise<BomView> {
  await bundleArticle(tx, scope, articleId);
  const where = whereScope(scope);
  const [versions, today, stockLocations] = await Promise.all([
    versionsFor(tx, scope, articleId),
    projectDay(tx, scope),
    tx.financeStockItem.findMany({
      where,
      distinct: ["location"],
      select: { location: true },
      orderBy: { location: "asc" },
    }),
  ]);
  const active = effectiveVersion(versions, today);
  const draft = versions.find((version) => version.activatedAt === null);
  const locations = stockLocations.map(({ location }) => location);
  if (requestedLocation && !locations.includes(requestedLocation))
    fail("INVENTORY_BOM_LOCATION", 422);
  const location =
    requestedLocation ?? (locations.length === 1 ? locations[0]! : null);
  const components = await componentsFor(
    tx,
    scope,
    versions.map(({ id }) => id),
  );
  const articles = await componentArticles(
    tx,
    scope,
    components.map((entry) => entry.articleId),
  );
  const balances =
    active && location ? await stockAt(tx, scope, active.id, location) : null;
  const amount = balances?.length
    ? Math.min(...balances.map((entry) => entry.possibleSets))
    : 0;
  const selected = active ?? draft ?? versions[0];
  return {
    definitionId: versions[0]?.definitionId ?? null,
    locations,
    location,
    activeVersionId: active?.id ?? null,
    draftVersionId: draft?.id ?? null,
    versions: versions.map((version) => ({
      id: version.id,
      version: version.version,
      revision: version.revision,
      status:
        version.id === active?.id
          ? "active"
          : version.activatedAt
            ? "historical"
            : "draft",
      description: version.description,
      validFrom: dayIso(version.validFrom),
      validUntil: dayIso(version.validUntil),
      components: components
        .filter((row) => row.versionId === version.id)
        .map((row) => componentView(row, articles.get(row.articleId)!)),
    })),
    availability: balances
      ? {
          quantity: amount,
          limitingArticleIds: balances
            .filter((entry) => entry.possibleSets === amount)
            .map((entry) => entry.articleId),
          components: balances,
        }
      : null,
    cost: {
      status: "incomplete",
      missingArticleIds: components
        .filter((row) => row.versionId === selected?.id)
        .map((row) => row.articleId),
      total: null,
      currency: null,
    },
  };
}

export async function bundleUsage(
  tx: DbTx,
  scope: Scope,
  componentId: string,
): Promise<z.infer<typeof bomUsageView>> {
  await requireInventoryAccess(tx, scope);
  const where = whereScope(scope);
  if (
    !(await tx.inventoryArticle.findFirst({
      where: { ...where, id: componentId },
      select: { id: true },
    }))
  )
    fail("NOT_FOUND", 404);
  const today = await projectDay(tx, scope);
  return {
    items: await tx.$queryRaw`
    SELECT a.id AS "articleId", a.sku, a.name, a.lifecycle, v.version, c.quantity, c."unitCode"
      FROM "InventorySetComponent" c
      JOIN "InventorySetVersion" v ON (v."workspaceId",v."projectId",v.id,v."articleId") = (c."workspaceId",c."projectId",c."versionId",c."setArticleId")
      JOIN "InventoryArticle" a ON (a."workspaceId",a."projectId",a.id) = (v."workspaceId",v."projectId",v."articleId")
     WHERE c."workspaceId" = ${scope.workspaceId}::uuid AND c."projectId" = ${scope.projectId}::uuid
       AND c."articleId" = ${componentId}::uuid
       AND v."validFrom" <= ${today}::date AND (v."validUntil" IS NULL OR v."validUntil" >= ${today}::date)
       AND NOT EXISTS (SELECT FROM "InventorySetVersion" newer
         WHERE (newer."workspaceId",newer."projectId",newer."articleId") = (v."workspaceId",v."projectId",v."articleId")
           AND newer."validFrom" <= ${today}::date AND newer.version > v.version)
     ORDER BY a.sku,a.id
  `,
  };
}

async function requireCompatibleSetTaxClass(
  tx: DbTx,
  scope: Scope,
  article: Article,
  articles: Map<string, Article>,
) {
  const taxClass = article.taxClassId
    ? await tx.erpTaxClass.findFirst({
        where: { ...whereScope(scope), id: article.taxClassId, active: true },
        select: { id: true },
      })
    : null;
  if (
    !taxClass ||
    [...articles.values()].some(
      (component) => component.taxClassId !== taxClass.id,
    )
  )
    fail("SALE_BUNDLE_TAX_CLASS_UNSUPPORTED");
}

export async function resolveSetComposition(
  tx: DbTx,
  scope: Scope,
  articleId: string,
): Promise<SetComposition> {
  const article = await bundleArticle(tx, scope, articleId);
  const blocked = articleOperations(article).sale;
  if (blocked) fail(blocked);
  const quality = (await qualityForArticles(tx, scope, [articleId])).get(
    articleId,
  );
  if (quality !== "complete") fail("ARTICLE_ACTIVATION_QUALITY");
  const version = await activeBundleVersion(tx, scope, articleId);
  if (!version) fail("INVENTORY_BOM_NO_ACTIVE_VERSION");
  const components = await componentsFor(tx, scope, [version.id]);
  const articles = await componentArticles(
    tx,
    scope,
    components.map((row) => row.articleId),
  );
  await requireCompatibleSetTaxClass(tx, scope, article, articles);
  return {
    articleId,
    versionId: version.id,
    version: version.version,
    components: components.map((row) => {
      const component = operationalComponent(articles.get(row.articleId));
      if (effectiveBaseUnit(component) !== row.baseUnitCode)
        fail("SALE_BUNDLE_COMPONENT_POSITION_REQUIRED");
      const {
        id: _id,
        quantity: _quantity,
        unitCode: _unit,
        note: _note,
        ...fields
      } = componentView(row, component);
      return fields;
    }),
  };
}

/** Read only the components of each selected set revision, in one scoped batch. */
export async function readEffectiveSetCostComponents(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
  on: string,
) {
  const result = new Map<string, Pick<Component, "articleId" | "baseUnitCode" | "quantityPerSet">[]>();
  if (!articleIds.length) return result;
  await requireInventoryAccess(tx, scope);
  const versions = await tx.$queryRaw<Pick<Version, "id" | "articleId" | "validUntil">[]>`
    SELECT DISTINCT ON ("articleId") id, "articleId", "validUntil"
    FROM "InventorySetVersion"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "articleId" IN (${Prisma.join(articleIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND "validFrom" <= ${on}::date
    ORDER BY "articleId", version DESC
  `;
  const articleByVersion = new Map(versions.filter(({ validUntil }) =>
    !validUntil || dayIso(validUntil)! >= on,
  ).map(({ id, articleId }) => [id, articleId]));
  if (!articleByVersion.size) return result;
  for (const { versionId, articleId, baseUnitCode, quantityPerSet } of await componentsFor(tx, scope, [...articleByVersion.keys()])) {
    const set = articleByVersion.get(versionId)!;
    const values = result.get(set) ?? [];
    values.push({ articleId, baseUnitCode, quantityPerSet });
    result.set(set, values);
  }
  return result;
}

/** Cost the dated bill of materials without consulting or reserving warehouse positions. */
export async function readSetCompositionForCalculation(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  on: string,
): Promise<{ composition: SetComposition | null } | null> {
  await requireInventoryAccess(tx, scope);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...whereScope(scope), id: articleId },
    select: { articleType: true },
  });
  if (article?.articleType !== "bundle") return null;
  const version = await bundleVersionOn(tx, scope, articleId, on);
  if (!version) return { composition: null };
  const rows = await componentsFor(tx, scope, [version.id]);
  const articles = await componentArticles(tx, scope, rows.map(({ articleId }) => articleId));
  return {
    composition: {
      articleId,
      versionId: version.id,
      version: version.version,
      components: rows.map((row) => {
        const component = articles.get(row.articleId);
        return {
          articleId: row.articleId,
          sku: component?.sku ?? "",
          name: component?.name ?? "",
          baseUnitCode: row.baseUnitCode,
          quantityPerSet: row.quantityPerSet,
        };
      }),
    },
  };
}

async function setPositionIds(
  tx: DbTx,
  scope: Scope,
  versionId: string,
  location: string,
) {
  const rows = await tx.$queryRaw<
    Pick<StockEvaluation, "articleId" | "itemId">[]
  >`
    SELECT "articleId", "itemId" FROM inventory_set_stock(
      ${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${versionId}::uuid, ${location}
    )
  `;
  return new Map(rows.map(({ articleId, itemId }) => [articleId, itemId]));
}

async function pinSetPositions(
  tx: DbTx,
  scope: Scope,
  composition: SetComposition,
  location: string,
): Promise<SetSnapshot> {
  const items = await setPositionIds(
    tx,
    scope,
    composition.versionId,
    location,
  );
  return {
    ...composition,
    location,
    components: composition.components.map((component) => {
      const itemId = items.get(component.articleId);
      if (!itemId) fail("SALE_BUNDLE_COMPONENT_POSITION_REQUIRED");
      return { ...component, itemId };
    }),
  };
}

export async function resolveSetForOffer(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  location: string,
): Promise<SetSnapshot> {
  const composition = await resolveSetComposition(tx, scope, articleId);
  return pinSetPositions(tx, scope, composition, location);
}

export async function validateSetComposition(
  tx: DbTx,
  scope: Scope,
  composition: SetComposition,
  requireClassAgreement = false,
) {
  const article = await bundleArticle(tx, scope, composition.articleId);
  const blocked = articleOperations(article).sale;
  if (blocked) fail(blocked);
  const version = await tx.inventorySetVersion.findFirst({
    where: {
      ...whereScope(scope),
      id: composition.versionId,
      articleId: composition.articleId,
      version: composition.version,
      activatedAt: { not: null },
    },
  });
  if (!version) fail("INVENTORY_BOM_VERSION_INVALID");
  const components = await componentsFor(tx, scope, [version.id]);
  const articles = await componentArticles(
    tx,
    scope,
    components.map((row) => row.articleId),
  );
  if (requireClassAgreement)
    await requireCompatibleSetTaxClass(tx, scope, article, articles);
  const saved = new Map(
    composition.components.map((row) => [row.articleId, row]),
  );
  if (
    saved.size !== components.length ||
    composition.components.length !== components.length
  )
    fail("INVENTORY_BOM_VERSION_INVALID");
  for (const component of components) {
    const current = operationalComponent(articles.get(component.articleId));
    const line = saved.get(component.articleId);
    if (
      !line ||
      line.quantityPerSet !== component.quantityPerSet ||
      line.baseUnitCode !== component.baseUnitCode ||
      effectiveBaseUnit(current) !== component.baseUnitCode
    )
      fail("INVENTORY_BOM_VERSION_INVALID");
  }
}

export async function validateSetOfferSnapshot(
  tx: DbTx,
  scope: Scope,
  snapshot: SetSnapshot,
  requireClassAgreement = false,
) {
  await validateSetComposition(tx, scope, snapshot, requireClassAgreement);
  const items = await setPositionIds(
    tx,
    scope,
    snapshot.versionId,
    snapshot.location,
  );
  if (
    snapshot.components.some(
      ({ articleId, itemId }) => items.get(articleId) !== itemId,
    )
  )
    fail("INVENTORY_BOM_VERSION_INVALID");
}

export async function allocateSetComposition(
  tx: DbTx,
  scope: Scope,
  composition: SetComposition,
  location?: string,
): Promise<SetSnapshot> {
  await validateSetComposition(tx, scope, composition, true);
  if (location) return pinSetPositions(tx, scope, composition, location);

  const candidates = await tx.$queryRaw<{ location: string }[]>`
    SELECT DISTINCT position.location
     FROM "FinanceStockItem" position
     WHERE position."workspaceId" = ${scope.workspaceId}::uuid
       AND position."projectId" = ${scope.projectId}::uuid
       AND position."articleId" = ${composition.components[0]!.articleId}::uuid
       AND NOT EXISTS (
         SELECT FROM inventory_set_stock(
           ${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${composition.versionId}::uuid, position.location
         ) stock WHERE stock."itemId" IS NULL
       )
     LIMIT 2
  `;
  if (candidates.length !== 1) fail("SET_LOCATION_REQUIRED");
  return pinSetPositions(tx, scope, composition, candidates[0]!.location);
}

/** Internal connector projection. The stock position's version changes on each quantity posting. */
export async function setAvailabilityContract(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  location: string,
) {
  await requireInventoryAccess(tx, scope);
  const article = await bundleArticle(tx, scope, articleId);
  const identity = await tx.inventoryArticle.findFirstOrThrow({
    where: { ...whereScope(scope), id: articleId },
    select: { ean: true, version: true },
  });
  const bom = await readBom(tx, scope, articleId, location);
  const active = bom.versions.find(
    (version) => version.id === bom.activeVersionId,
  );
  const itemIds =
    bom.availability?.components.flatMap((row) =>
      row.itemId ? [row.itemId] : [],
    ) ?? [];
  const balances = await tx.financeStockItem.findMany({
    where: { ...whereScope(scope), id: { in: itemIds } },
    select: { id: true, version: true },
  });
  return {
    articleId,
    sku: article.sku,
    gtin: identity.ean,
    articleRevision: identity.version,
    saleLifecycleAllowed: !articleOperations(article).sale,
    location,
    version: active?.version ?? null,
    versionId: active?.id ?? null,
    components:
      active?.components.map(
        ({ articleId, sku, quantityPerSet, baseUnitCode }) => ({
          articleId,
          sku,
          quantityPerSet,
          baseUnitCode,
        }),
      ) ?? [],
    availability: bom.availability,
    stockRevisions: balances.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** Consumers resolve affected sets through the reverse index when polling or handling this event. */
export async function publishSetComponentStockChange(
  tx: DbTx,
  scope: Scope,
  change: { articleId: string; stockItemId: string; movementId: string },
) {
  const used = await tx.inventorySetComponent.findFirst({
    where: { ...whereScope(scope), articleId: change.articleId },
    select: { id: true },
  });
  if (!used) return;
  await publishEvent(tx, scope, {
    type: "inventory.bundle.component_stock_changed",
    origin: "inventory",
    actor: { kind: "user", id: scope.userId },
    subject: { type: "inventory.article", id: change.articleId },
    data: { stockItemId: change.stockItemId, movementId: change.movementId },
  });
}

export async function availableSetLocations(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
  page?: { offset: number; limit: number },
) {
  if (!articleIds.length) return new Map<string, string[]>();
  const today = await projectDay(tx, scope);
  const rows = await tx.$queryRaw<{ articleId: string; locations: string[] }[]>`
    WITH latest AS (
      SELECT DISTINCT ON ("articleId") id,"articleId","validUntil"
        FROM "InventorySetVersion"
       WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
         AND "articleId" = ANY(${articleIds}::uuid[]) AND "validFrom" <= ${today}::date
       ORDER BY "articleId",version DESC
    ), locations AS (
      SELECT DISTINCT location FROM "FinanceStockItem"
       WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
    )
    SELECT v."articleId", ARRAY(
      SELECT l.location FROM locations l
       WHERE NOT EXISTS (SELECT FROM inventory_set_stock(${scope.workspaceId}::uuid,${scope.projectId}::uuid,v.id,l.location) stock WHERE stock."itemId" IS NULL)
       ORDER BY l.location
       ${page ? Prisma.sql`OFFSET ${page.offset} LIMIT ${page.limit}` : Prisma.empty}
    ) AS locations
      FROM latest v
     WHERE (v."validUntil" IS NULL OR v."validUntil" >= ${today}::date)
  `;
  return new Map(
    rows.map(({ articleId, locations }) => [articleId, locations]),
  );
}
