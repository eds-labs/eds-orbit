import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inheritedRelationKind,
  relationQuery,
  type RelationView,
  type RelationKind,
  type InheritedRelationKind,
  type relationEdit,
} from "../../../../../packages/schemas/src/inventory-relations.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  relationLanguages,
  relationNameSql,
  relationScope,
  relationSearch,
  relationTargets,
} from "./relation-projection.ts";

export type RelationSource = { type: "article" | "group"; id: string };
type Edit = z.infer<typeof relationEdit>;
type Query = z.infer<typeof relationQuery>;
type Link = Prisma.InventoryArticleRelationGetPayload<object>;
type RawLink = Omit<RelationView["items"][number], "target"> & {
  peerId: string;
};
const compatibility = "compatible";
const key = (kind: string, targetId: string) => `${kind}:${targetId}`;
const kindOrder = {
  accessory: 0,
  spare_part: 1,
  alternative: 2,
  cross_sell: 3,
  up_sell: 4,
  compatible: 5,
} as const;

function fail(code: string, status = 409): never {
  throw new DomainError(code, status);
}

async function sourceContext(tx: DbTx, scope: Scope, source: RelationSource) {
  const where = relationScope(scope);
  if (source.type === "group") {
    const group = await tx.inventoryVariantGroup.findFirst({
      where: { ...where, id: source.id },
      select: { version: true },
    });
    if (!group) fail("NOT_FOUND", 404);
    return { version: group.version, groupId: null, groupVersion: null };
  }
  const [article, variant] = await Promise.all([
    tx.inventoryArticle.findFirst({
      where: { ...where, id: source.id },
      select: { version: true },
    }),
    tx.inventoryVariant.findFirst({
      where: { ...where, articleId: source.id },
      select: { groupId: true },
    }),
  ]);
  if (!article) fail("NOT_FOUND", 404);
  const group = variant
    ? await tx.inventoryVariantGroup.findFirst({
        where: { ...where, id: variant.groupId },
        select: { version: true },
      })
    : null;
  return {
    version: article.version,
    groupId: variant?.groupId ?? null,
    groupVersion: group?.version ?? null,
  };
}

function storedLinks(
  tx: DbTx,
  scope: Scope,
  source: RelationSource,
  active?: boolean,
) {
  return tx.inventoryArticleRelation.findMany({
    where: {
      ...relationScope(scope),
      active,
      ...(source.type === "group"
        ? { sourceGroupId: source.id }
        : {
            OR: [
              { sourceArticleId: source.id },
              { kind: compatibility, targetArticleId: source.id },
            ],
          }),
    },
    orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
  });
}

const peer = (row: Link, sourceId: string) =>
  row.targetArticleId === sourceId && row.kind === compatibility
    ? row.sourceArticleId!
    : row.targetArticleId;

async function variantOverrides(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  hasGroup: boolean,
) {
  if (!hasGroup)
    return {
      replaceKinds: [] as InheritedRelationKind[],
      exclusions: [] as Edit["exclusions"],
    };
  const where = { ...relationScope(scope), articleId };
  const [policy, rows] = await Promise.all([
    tx.inventoryArticleRelationPolicy.findFirst({
      where,
      select: { replaceKinds: true },
    }),
    tx.inventoryArticleRelationExclusion.findMany({
      where,
      select: { kind: true, targetArticleId: true },
      orderBy: [{ kind: "asc" }, { targetArticleId: "asc" }],
    }),
  ]);
  return {
    replaceKinds: (policy?.replaceKinds ?? []) as InheritedRelationKind[],
    exclusions: rows.map(({ kind, targetArticleId }) => ({
      kind: kind as InheritedRelationKind,
      targetId: targetArticleId,
    })),
  };
}

async function relationsPage(
  tx: DbTx,
  scope: Scope,
  source: RelationSource,
  query: Query,
  languages: Awaited<ReturnType<typeof relationLanguages>>,
) {
  const { direction, kind, page, pageSize } = query;
  if (source.type === "group" && direction !== "outgoing")
    return { items: [] as RawLink[], total: 0 };
  const tenant = Prisma.sql`r."workspaceId" = ${scope.workspaceId}::uuid AND r."projectId" = ${scope.projectId}::uuid`;
  const id = Prisma.sql`${source.id}::uuid`;
  const base =
    source.type === "group"
      ? Prisma.sql`SELECT r.id,r.kind,r."sourceGroupId" AS "sourceId",r."sourceGroupId",r.note,r."sortOrder",'group' AS origin,r."targetArticleId" AS "peerId"
      FROM "InventoryArticleRelation" r WHERE ${tenant} AND r."sourceGroupId" = ${id} AND r.active`
      : Prisma.sql`SELECT r.id,r.kind,r."sourceId",r."sourceGroupId",r.note,r."sortOrder",r.origin,
        ${direction === "incoming" ? Prisma.sql`r."sourceId"` : Prisma.sql`r."targetId"`} AS "peerId"
      FROM "InventoryEffectiveArticleRelation" r WHERE ${tenant}
        AND ${direction === "incoming" ? Prisma.sql`r."targetId"` : Prisma.sql`r."sourceId"`} = ${id}
        AND ${direction === "compatibility" || (kind === "compatible" && direction === "outgoing") ? Prisma.sql`r.kind = 'compatible'` : Prisma.sql`r.kind <> 'compatible'`}`;
  const ordering =
    direction === "compatibility" || kind === "compatible"
      ? Prisma.sql`lower(display), "peerId", id`
      : direction === "incoming"
        ? Prisma.sql`kind, lower(display), "peerId", id`
        : Prisma.sql`kind, (origin = 'group'), "sortOrder", lower(display), "peerId", id`;
  const [result] = await tx.$queryRaw<{ items: RawLink[]; total: number }[]>`
    WITH matching AS (
      SELECT e.*, localized.name AS display FROM (${base}) e
      JOIN "InventoryArticle" article ON (article."workspaceId",article."projectId",article.id) = (${scope.workspaceId}::uuid,${scope.projectId}::uuid,e."peerId")
      ${relationNameSql(languages)} WHERE true ${kind ? Prisma.sql`AND e.kind = ${kind}` : Prisma.empty} ${relationSearch(query.q)}
    ), page_rows AS (
      SELECT * FROM matching ORDER BY ${ordering} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(page_rows) - 'display' - 'sortOrder' ORDER BY ${ordering}) FROM page_rows), '[]'::jsonb) AS items,
      (SELECT count(*)::int FROM matching) AS total
  `;
  return result!;
}

export async function readRelations(
  tx: DbTx,
  scope: Scope,
  source: RelationSource,
  query: Query,
): Promise<RelationView> {
  const [{ groupId, groupVersion, version }, languages] = await Promise.all([
    sourceContext(tx, scope, source),
    relationLanguages(tx, scope, query.locale),
  ]);
  const [owned, templates, overrides, page] = await Promise.all([
    storedLinks(tx, scope, source),
    groupId ? storedLinks(tx, scope, { type: "group", id: groupId }, true) : [],
    variantOverrides(tx, scope, source.id, Boolean(groupId)),
    relationsPage(tx, scope, source, query, languages),
  ]);
  const targets = await relationTargets(
    tx,
    scope,
    [
      ...owned.map((entry) => peer(entry, source.id)),
      ...templates.map((entry) => entry.targetArticleId),
      ...page.items.map(({ peerId }) => peerId),
    ],
    languages,
    query.location,
  );
  const storedView = (row: Link) => ({
    id: row.id,
    kind: row.kind as RelationKind,
    active: row.active,
    note: row.note,
    target: targets.get(peer(row, source.id))!,
  });
  return {
    id: source.id,
    version,
    groupId,
    groupVersion,
    ...overrides,
    own: owned
      .sort(
        (a, b) =>
          kindOrder[a.kind as RelationKind] -
            kindOrder[b.kind as RelationKind] ||
          (a.kind === compatibility
            ? targets
                .get(peer(a, source.id))!
                .name.localeCompare(
                  targets.get(peer(b, source.id))!.name,
                  languages.requested,
                ) || peer(a, source.id).localeCompare(peer(b, source.id))
            : a.sortOrder - b.sortOrder),
      )
      .map(storedView),
    templates: templates.map(storedView),
    suppressedSelfKinds: templates
      .filter((entry) => entry.targetArticleId === source.id)
      .map((entry) => entry.kind as InheritedRelationKind),
    items: page.items.map(({ peerId, ...entry }) => ({
      ...entry,
      target: targets.get(peerId)!,
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

async function saveVariantOverrides(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: Edit,
) {
  const where = { ...relationScope(scope), articleId };
  const old = await variantOverrides(tx, scope, articleId, true);
  const replaceKinds = [...input.replaceKinds].sort();
  if (
    JSON.stringify([...old.replaceKinds].sort()) !==
    JSON.stringify(replaceKinds)
  ) {
    await tx.inventoryArticleRelationPolicy.upsert({
      where: { projectId_articleId: { projectId: scope.projectId, articleId } },
      create: { ...where, replaceKinds },
      update: { replaceKinds },
    });
  }
  const before = new Set(
    old.exclusions.map(({ kind, targetId }) => key(kind, targetId)),
  );
  const after = new Set(
    input.exclusions.map(({ kind, targetId }) => key(kind, targetId)),
  );
  const removed = old.exclusions.filter(
    ({ kind, targetId }) => !after.has(key(kind, targetId)),
  );
  if (removed.length)
    await tx.inventoryArticleRelationExclusion.deleteMany({
      where: {
        ...where,
        OR: removed.map(({ kind, targetId }) => ({
          kind,
          targetArticleId: targetId,
        })),
      },
    });
  const added = input.exclusions.filter(
    ({ kind, targetId }) => !before.has(key(kind, targetId)),
  );
  if (added.length)
    await tx.inventoryArticleRelationExclusion.createMany({
      data: added.map(({ kind, targetId }) => ({
        ...where,
        kind,
        targetArticleId: targetId,
      })),
    });
}

export async function writeRelations(
  tx: DbTx,
  scope: Scope,
  source: RelationSource,
  input: Edit,
) {
  const current = await sourceContext(tx, scope, source);
  if (
    current.version !== input.version ||
    current.groupVersion !== input.groupVersion
  )
    fail("INVENTORY_RELATION_VERSION_CONFLICT");
  const entries = input.entries.map((entry) => ({
    ...entry,
    targetId: entry.targetId.toLowerCase(),
  }));
  const exclusions = input.exclusions.map((entry) => ({
    ...entry,
    targetId: entry.targetId.toLowerCase(),
  }));
  if (
    new Set(entries.map(({ kind, targetId }) => key(kind, targetId))).size !==
      entries.length ||
    new Set(exclusions.map(({ kind, targetId }) => key(kind, targetId)))
      .size !== exclusions.length ||
    new Set(input.replaceKinds).size !== input.replaceKinds.length
  )
    fail("INVENTORY_RELATION_DUPLICATE", 422);
  if (
    source.type === "group" &&
    entries.some(({ kind }) => !inheritedRelationKind.safeParse(kind).success)
  )
    fail("INVENTORY_RELATION_GROUP_KIND", 422);
  if (!current.groupId && (exclusions.length || input.replaceKinds.length))
    fail("INVENTORY_RELATION_VARIANT_REQUIRED", 422);
  const targetIds = [
    ...new Set([...entries, ...exclusions].map(({ targetId }) => targetId)),
  ];
  if (source.type === "article" && targetIds.includes(source.id))
    fail("INVENTORY_RELATION_SELF", 422);
  const where = relationScope(scope);
  if (
    targetIds.length !==
    (await tx.inventoryArticle.count({
      where: { ...where, id: { in: targetIds } },
    }))
  )
    fail("NOT_FOUND", 404);
  const prior = await storedLinks(tx, scope, source);
  const priorByKey = new Map(
    prior.map((row) => [key(row.kind, peer(row, source.id)), row]),
  );
  const newRows: Prisma.InventoryArticleRelationCreateManyInput[] = [];
  const entered = new Set(
    entries.map((entry) => key(entry.kind, entry.targetId)),
  );
  const touched = new Set<string>();
  const counters = new Map<string, number>();
  const now = new Date();
  for (const entry of entries) {
    const previous = priorByKey.get(key(entry.kind, entry.targetId));
    const sortOrder =
      entry.kind === compatibility ? 0 : (counters.get(entry.kind) ?? 0);
    if (entry.active && entry.kind !== compatibility)
      counters.set(entry.kind, sortOrder + 1);
    const changes = {
      active: entry.active,
      note: entry.note,
      sortOrder: entry.active ? sortOrder : (previous?.sortOrder ?? 0),
      updatedAt: now,
      updatedBy: scope.userId,
    };
    if (
      previous?.note === changes.note &&
      previous.active === changes.active &&
      previous.sortOrder === changes.sortOrder
    )
      continue;
    if (entry.kind === compatibility) touched.add(entry.targetId);
    if (previous) {
      await tx.inventoryArticleRelation.update({
        where: { id: previous.id },
        data: { ...changes, version: { increment: 1 } },
      });
    } else {
      const reversed =
        entry.kind === compatibility && entry.targetId < source.id;
      newRows.push({
        ...ids(scope),
        ...changes,
        kind: entry.kind,
        createdBy: scope.userId,
        sourceArticleId:
          source.type === "article"
            ? reversed
              ? entry.targetId
              : source.id
            : null,
        sourceGroupId: source.type === "group" ? source.id : null,
        targetArticleId: reversed ? source.id : entry.targetId,
      });
    }
  }
  if (newRows.length)
    await tx.inventoryArticleRelation.createMany({ data: newRows });
  const archived = prior.filter(
    (row) => row.active && !entered.has(key(row.kind, peer(row, source.id))),
  );
  for (const row of archived)
    if (row.kind === compatibility) touched.add(peer(row, source.id));
  if (archived.length)
    await tx.inventoryArticleRelation.updateMany({
      where: { ...where, id: { in: archived.map(({ id }) => id) } },
      data: {
        active: false,
        updatedAt: now,
        updatedBy: scope.userId,
        version: { increment: 1 },
      },
    });
  if (current.groupId)
    await saveVariantOverrides(tx, scope, source.id, { ...input, exclusions });
  const advanced =
    source.type === "group"
      ? await tx.inventoryVariantGroup.updateMany({
          where: { ...where, id: source.id, version: input.version },
          data: { version: { increment: 1 }, updatedAt: now },
        })
      : await tx.inventoryArticle.updateMany({
          where: { ...where, id: source.id, version: input.version },
          data: { version: { increment: 1 } },
        });
  if (!advanced.count) fail("INVENTORY_RELATION_VERSION_CONFLICT");
  if (touched.size)
    await tx.inventoryArticle.updateMany({
      where: { ...where, id: { in: [...touched].sort() } },
      data: { version: { increment: 1 } },
    });
  await audit(tx, scope, "inventory.article_relations.updated", source.id, {
    sourceType: source.type,
    active: entries.filter((entry) => entry.active).length,
    archived: archived.length,
    relatedRevisionCount: touched.size,
  });
  return readRelations(tx, scope, source, relationQuery.parse({}));
}
