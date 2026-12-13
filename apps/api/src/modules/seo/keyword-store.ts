import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { assertSeoCapacity, researchEvidenceDays, seoLicense } from "./seo-licensing.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSite, seoTenant } from "./intelligence-store.ts";
import {
  type KeywordBulkInput,
  type KeywordClusterInput,
  type KeywordEntry,
  type KeywordPatch,
  type KeywordQuery,
} from "./keyword-contract.ts";
import { keywordOpportunity } from "./keyword-opportunity.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  keywordVisibility,
  type KeywordVisibilityProof,
} from "./keyword-visibility.ts";
import type { SeoKeywordObservation } from "./provider/index.ts";

const day = 86_400_000;
export const keywordObservationDays = 400;
const historyCutoff = (days = keywordObservationDays) => new Date(Date.now() - days * day);
const maxKeywordsPerSite = 10_000;
type Row = NonNullable<Awaited<ReturnType<DbTx["seoKeyword"]["findFirst"]>>>;
type Measurement = NonNullable<
  Awaited<ReturnType<DbTx["seoKeywordMeasurement"]["findFirst"]>>
>;

export const keywordKey = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const websiteScope = (scope: Scope, websiteId: string) => ({
  ...seoTenant(scope),
  websiteId,
});

async function requireSite(tx: DbTx, scope: Scope, id: string, write = false) {
  await requireSeoAccess(tx, scope, write ? SEO_MANAGE : SEO_READ);
  return seoSite(tx, scope, id);
}

const measurementView = (m: Measurement) => ({
  ...(m.data as unknown as SeoKeywordObservation),
  provider: m.provider,
  capability: m.capability,
  observedAt: m.observedAt,
});

type Visibility = {
  averagePosition: number;
  impressions: number;
  clicks: number;
  observedAt: Date;
  startDate?: string;
  endDate?: string;
  marketCoverage: "sitewide";
};
type VisibilityIndex = Map<string, Visibility>;
function visibilityIndex(
  evidence: Awaited<ReturnType<typeof keywordVisibility>>,
): VisibilityIndex {
  const values: VisibilityIndex = new Map();
  if (!evidence) return values;
  const { rows, observedAt, startDate, endDate } = evidence;
  for (const {
    keys: [query],
    position,
    impressions,
    clicks,
  } of rows) {
    const key = keywordKey(query);
    if (
      position <= 0 ||
      !impressions ||
      (values.get(key)?.impressions ?? 0) >= impressions
    )
      continue;
    values.set(key, {
      averagePosition: position,
      impressions,
      clicks,
      observedAt,
      startDate,
      endDate,
      marketCoverage: "sitewide",
    });
  }
  return values;
}
function rowView(
  row: Row,
  measurement: Measurement | undefined,
  searchConsole?: Visibility,
) {
  const latestMeasurement = measurement ? measurementView(measurement) : null;
  return {
    id: row.id,
    keyword: row.keyword,
    country: row.country,
    language: row.language,
    market: row.market,
    stage: row.stage,
    clusterId: row.clusterId,
    landingPages: row.landingPages,
    intent: row.intent,
    businessRelevance: row.businessRelevance,
    priority: row.priority,
    targetPosition: row.targetPosition,
    status: row.status,
    tags: row.tags,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    latestMeasurement,
    searchConsole: searchConsole ?? null,
    opportunity: keywordOpportunity(
      row,
      latestMeasurement,
      searchConsole?.averagePosition ?? null,
    ),
  };
}

const latest = (days = keywordObservationDays) => ({
  where: { observedAt: { gte: historyCutoff(days) } },
  orderBy: [{ observedAt: "desc" as const }, { id: "desc" as const }],
  take: 1,
});

const sortFields = {
  keyword: 'k."normalized"',
  country: 'k."country"',
  language: 'k."language"',
  market: 'k."market"',
  stage: 'k."stage"',
  status: 'k."status"',
  intent: 'k."intent"',
  businessRelevance: 'k."businessRelevance"',
  priority: 'k."priority"',
  targetPosition: 'k."targetPosition"',
  searchVolume: 'm."searchVolume"',
  cpcUsd: 'm."cpcUsd"',
  adsCompetition: 'm."adsCompetition"',
  organicDifficulty: 'm."organicDifficulty"',
  opportunity: 'k."opportunityScore"',
  updatedAt: 'k."updatedAt"',
} satisfies Record<KeywordQuery["sort"], string>;

export async function listKeywords(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  q: KeywordQuery,
  proof?: KeywordVisibilityProof | null,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ);
  await seoSite(tx, scope, websiteId);
  const professional = seoLicense(entitlement).professional;
  const retention = researchEvidenceDays(entitlement, keywordObservationDays);
  const key = websiteScope(scope, websiteId);
  const term = q.query ? keywordKey(q.query).replace(/[\\%_]/g, "\\$&") : null;
  const where = Prisma.sql`
    k."workspaceId" = ${key.workspaceId}::uuid AND k."projectId" = ${key.projectId}::uuid
    AND k."websiteId" = ${websiteId}::uuid AND k."status" = ${q.status ?? "active"}
    ${term ? Prisma.sql`AND k."normalized" LIKE ${"%" + term + "%"}` : Prisma.empty}
    ${q.stage ? Prisma.sql`AND k."stage" = ${q.stage}` : Prisma.empty}
    ${q.clusterId ? Prisma.sql`AND k."clusterId" = ${q.clusterId}::uuid` : Prisma.empty}
    ${
      q.favorite
        ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM "SeoKeywordFavorite" f WHERE f."workspaceId" = k."workspaceId"
      AND f."projectId" = k."projectId" AND f."websiteId" = k."websiteId"
      AND f."keywordId" = k.id AND f."userId" = ${scope.userId})`
        : Prisma.empty
    }
  `;
  const visibility = visibilityIndex(
    await keywordVisibility(tx, scope, websiteId, proof),
  );
  const requested = sortFields[q.sort];
  const order = !professional && (requested.startsWith("m.") || q.sort === "opportunity") ? sortFields.keyword : requested;
  const positions =
    professional && q.sort === "opportunity" && visibility.size
      ? JSON.stringify(
          Array.from(visibility, ([normalized, value]) => ({
            normalized,
            position: value.averagePosition,
          })),
        )
      : null;
  const orderBy = positions
    ? Prisma.sql`
    CASE WHEN v.position IS NULL THEN k."opportunityScore"
      ELSE FLOOR(0.5 + 100 * (k."opportunityPoints" + 10 * GREATEST(0, 1 - ABS(14 - v.position) / 50))
        / (k."opportunityWeight" + 10))
    END
  `
    : Prisma.raw(order);
  const direction = q.direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const [ids, count] = await Promise.all([
    tx.$queryRaw<{ id: string }[]>`
      SELECT k.id FROM "SeoKeyword" k
      ${
        order.startsWith("m.")
          ? Prisma.sql`
        LEFT JOIN LATERAL (
          SELECT "searchVolume", "cpcUsd", "adsCompetition", "organicDifficulty"
          FROM "SeoKeywordMeasurement"
          WHERE "workspaceId" = k."workspaceId" AND "projectId" = k."projectId"
            AND "websiteId" = k."websiteId" AND "keywordId" = k.id AND "observedAt" >= ${historyCutoff(retention)}
          ORDER BY "observedAt" DESC, id DESC LIMIT 1
        ) m ON TRUE
      `
          : Prisma.empty
      }
      ${
        positions
          ? Prisma.sql`
        LEFT JOIN jsonb_to_recordset(${positions}::jsonb) v(normalized text, position double precision)
        ON v.normalized = k."normalized"
      `
          : Prisma.empty
      }
      WHERE ${where}
      ORDER BY ${orderBy} ${direction} NULLS LAST, k.id ASC
      LIMIT ${q.limit} OFFSET ${q.offset}
    `,
    tx.$queryRaw<
      { count: number }[]
    >`SELECT count(*)::int AS count FROM "SeoKeyword" k WHERE ${where}`,
  ]);
  const rows = await tx.seoKeyword.findMany({
    where: { ...key, id: { in: ids.map(({ id }) => id) } },
    include: { measurements: professional ? latest(retention) : false },
  });
  const byId = new Map(
    rows.map((row) => [
      row.id,
      rowView(row, row.measurements?.[0], visibility.get(row.normalized)),
    ]),
  );
  return {
    items: ids.flatMap(({ id }) => (byId.has(id) ? [byId.get(id)!] : [])),
    total: count[0]?.count ?? 0,
  };
}

async function keywordRow(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const row = await tx.seoKeyword.findFirst({
    where: { ...websiteScope(scope, websiteId), id },
  });
  if (!row) throw new DomainError("SEO_KEYWORD_NOT_FOUND", 404);
  return row;
}

export async function getKeyword(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  proof?: KeywordVisibilityProof | null,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ);
  const retention = researchEvidenceDays(entitlement, keywordObservationDays);
  await seoSite(tx, scope, websiteId);
  const row = await keywordRow(tx, scope, websiteId, id);
  const measurements = seoLicense(entitlement).professional ? await tx.seoKeywordMeasurement.findMany({
    ...latest(retention),
    take: 40,
    where: {
      ...latest(retention).where,
      ...websiteScope(scope, websiteId),
      keywordId: id,
    },
  }) : [];
  const visibility = visibilityIndex(
    await keywordVisibility(tx, scope, websiteId, proof),
  );
  return {
    ...rowView(row, measurements[0], visibility.get(row.normalized)),
    measurements: measurements.map(measurementView),
  };
}

async function validateStrategy(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  siteUrl: string,
  patch: KeywordPatch,
) {
  if (patch.clusterId) await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  if (
    patch.clusterId &&
    !(await tx.seoKeywordCluster.findFirst({
      where: { ...websiteScope(scope, websiteId), id: patch.clusterId },
      select: { id: true },
    }))
  )
    throw new DomainError("SEO_KEYWORD_CLUSTER_NOT_FOUND", 404);
  if (!patch.landingPages) return;
  const unique = new Set(
    patch.landingPages.map(({ url }) => new URL(url).href),
  );
  const site = new URL(siteUrl);
  const basePath = site.pathname.replace(/\/$/, "");
  const outsideSite = patch.landingPages.some(({ url }) => {
    const page = new URL(url);
    return (
      page.origin !== site.origin ||
      (page.pathname !== basePath && !page.pathname.startsWith(basePath + "/"))
    );
  });
  if (
    outsideSite ||
    unique.size !== patch.landingPages.length ||
    patch.landingPages.filter(({ role }) => role === "primary").length > 1
  )
    throw new DomainError("SEO_KEYWORD_LANDING_PAGES_INVALID", 400);
}

export function storedOpportunity(
  strategy: Parameters<typeof keywordOpportunity>[0],
  measurement: Parameters<typeof keywordOpportunity>[1],
) {
  const { score, points, usedWeight } = keywordOpportunity(
    strategy,
    measurement,
  );
  return {
    opportunityScore: score,
    opportunityPoints: points,
    opportunityWeight: usedWeight,
  };
}

function normalizedFields(entry: KeywordEntry) {
  return {
    normalized: keywordKey(entry.keyword),
    country: entry.country,
    language: entry.language,
  };
}

async function checkKeywordCapacity(
  tx: DbTx, scope: Scope, next: Pick<KeywordEntry, "status" | "stage">,
  prior?: Pick<KeywordEntry, "status" | "stage">,
) {
  if (next.status !== "active") return;
  const createsActive = prior?.status !== "active";
  const addsTracked = next.stage === "tracked" && (createsActive || prior?.stage !== "tracked");
  if (!createsActive && !addsTracked) return;
  const limits = seoLicense(await requireSeoAccess(tx, scope, SEO_MANAGE, addsTracked ? "professional" : "basic")).limits;
  const where = { ...seoTenant(scope), status: "active", website: { archivedAt: null } };
  if (createsActive && limits.keywords !== null)
    assertSeoCapacity(limits.keywords, await tx.seoKeyword.count({ where }));
  if (addsTracked && limits.trackedKeywords !== null)
    assertSeoCapacity(limits.trackedKeywords, await tx.seoKeyword.count({ where: { ...where, stage: "tracked" } }));
}

async function upsertKeyword(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  entry: KeywordEntry,
  preserve: boolean,
) {
  const key = { ...websiteScope(scope, websiteId), ...normalizedFields(entry) };
  const existing = await tx.seoKeyword.findUnique({
    where: { workspaceId_projectId_websiteId_normalized_country_language: key },
  });
  if (existing) {
    if (preserve) return existing;
    throw new DomainError("SEO_KEYWORD_ALREADY_EXISTS", 409);
  }
  if (
    (await tx.seoKeyword.count({ where: websiteScope(scope, websiteId) })) >=
    maxKeywordsPerSite
  )
    throw new DomainError("SEO_KEYWORD_WEBSITE_LIMIT", 409);
  await checkKeywordCapacity(tx, scope, entry);
  return tx.seoKeyword.create({
    data: {
      ...entry,
      ...key,
      tags: [...new Set(entry.tags)],
      ...storedOpportunity(entry, null),
    },
  });
}

export async function saveKeyword(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  entry: KeywordEntry,
) {
  const site = await requireSite(tx, scope, websiteId, true);
  await validateStrategy(tx, scope, websiteId, site.url, entry);
  const row = await upsertKeyword(tx, scope, websiteId, entry, false);
  await audit(tx, scope, "seo.keyword_created", websiteId, {
    keywordId: row.id,
  });
  return rowView(row, undefined);
}

async function updateKeyword(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  patch: KeywordPatch,
) {
  const key = websiteScope(scope, websiteId);
  const row = await keywordRow(tx, scope, websiteId, id);
  await checkKeywordCapacity(tx, scope, { status: (patch.status ?? row.status) as KeywordEntry["status"], stage: (patch.stage ?? row.stage) as KeywordEntry["stage"] }, { status: row.status as KeywordEntry["status"], stage: row.stage as KeywordEntry["stage"] });
  const entitlement = await requireSeoAccess(tx, scope, SEO_MANAGE);
  const m = seoLicense(entitlement).professional ? await tx.seoKeywordMeasurement.findFirst({
    where: { ...key, keywordId: id, observedAt: { gte: historyCutoff(researchEvidenceDays(entitlement, keywordObservationDays)) } },
    orderBy: latest().orderBy,
  }) : null;
  const saved = await tx.seoKeyword.update({
    where: { id },
    data: {
      ...patch,
      ...(patch.tags ? { tags: [...new Set(patch.tags)] } : {}),
      ...storedOpportunity({ ...row, ...patch }, m && measurementView(m)),
    },
  });
  return rowView(saved, m ?? undefined);
}

export async function patchKeyword(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  patch: KeywordPatch,
) {
  const site = await requireSite(tx, scope, websiteId, true);
  await validateStrategy(tx, scope, websiteId, site.url, patch);
  const result = await updateKeyword(tx, scope, websiteId, id, patch);
  await audit(tx, scope, "seo.keyword_updated", websiteId, {
    keywordId: id,
    fields: Object.keys(patch),
  });
  return result;
}

export async function bulkPatchKeywords(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: KeywordBulkInput,
) {
  const site = await requireSite(tx, scope, websiteId, true);
  await validateStrategy(tx, scope, websiteId, site.url, input.patch);
  const items = [];
  for (const id of new Set(input.ids))
    items.push(await updateKeyword(tx, scope, websiteId, id, input.patch));
  await audit(tx, scope, "seo.keywords_updated", websiteId, {
    count: items.length,
    fields: Object.keys(input.patch),
  });
  return { items };
}

export async function importKeywords(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  entries: KeywordEntry[],
) {
  const site = await requireSite(tx, scope, websiteId, true);
  const items = [];
  for (const entry of entries) {
    await validateStrategy(tx, scope, websiteId, site.url, entry);
    items.push(
      rowView(
        await upsertKeyword(tx, scope, websiteId, entry, true),
        undefined,
      ),
    );
  }
  await audit(tx, scope, "seo.keywords_imported", websiteId, {
    count: items.length,
  });
  return { items };
}

export async function recordKeywordObservation(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  entry: KeywordEntry,
  observation: SeoKeywordObservation,
  provenance: {
    researchId: string;
    provider: string;
    capability: string;
    observedAt: Date;
  },
) {
  const row = await upsertKeyword(tx, scope, websiteId, entry, true);
  const key = {
    ...websiteScope(scope, websiteId),
    keywordId: row.id,
    researchId: provenance.researchId,
  };
  await tx.seoKeywordMeasurement.createMany({
    data: [
      {
        ...key,
        ...provenance,
        data: observation,
        searchVolume: observation.searchVolume,
        cpcUsd: observation.cpcUsd,
        adsCompetition: observation.adsCompetition,
        organicDifficulty: observation.organicDifficulty,
      },
    ],
    skipDuplicates: true,
  });
  const chosen = await tx.seoKeywordMeasurement.findFirstOrThrow({
    where: {
      ...websiteScope(scope, websiteId),
      keywordId: row.id,
      observedAt: { gte: historyCutoff() },
    },
    orderBy: latest().orderBy,
  });
  const saved = await tx.seoKeyword.update({
    where: { id: row.id },
    data: storedOpportunity(row, measurementView(chosen)),
  });
  return rowView(saved, chosen);
}

export async function listKeywordClusters(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  return {
    items: await tx.seoKeywordCluster.findMany({
      where: websiteScope(scope, websiteId),
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, parentId: true },
    }),
  };
}

export async function saveKeywordCluster(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: KeywordClusterInput,
) {
  await requireSite(tx, scope, websiteId, true);
  const key = websiteScope(scope, websiteId);
  const { items } = await listKeywordClusters(tx, scope, websiteId);
  const byId = new Map(items.map((item) => [item.id, item]));
  if (
    (input.id && !byId.has(input.id)) ||
    (input.parentId && !byId.has(input.parentId))
  )
    throw new DomainError("SEO_KEYWORD_CLUSTER_NOT_FOUND", 404);
  if (!input.id && items.length >= 500)
    throw new DomainError("SEO_KEYWORD_CLUSTER_LIMIT", 409);
  const parentId =
    input.parentId === undefined && input.id
      ? byId.get(input.id)!.parentId
      : (input.parentId ?? null);
  for (
    let cursor = parentId;
    cursor;
    cursor = byId.get(cursor)?.parentId ?? null
  )
    if (cursor === input.id)
      throw new DomainError("SEO_KEYWORD_CLUSTER_CYCLE", 409);
  const select = { id: true, name: true, parentId: true };
  const saved = input.id
    ? await tx.seoKeywordCluster.update({
        where: { id: input.id },
        data: { name: input.name, parentId },
        select,
      })
    : await tx.seoKeywordCluster.create({
        data: { ...key, name: input.name, parentId },
        select,
      });
  await audit(tx, scope, "seo.keyword_cluster_saved", websiteId, {
    clusterId: saved.id,
  });
  return saved;
}

export async function listKeywordFavorites(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  await requireSite(tx, scope, websiteId);
  const favorites = await tx.seoKeywordFavorite.findMany({
    where: { ...websiteScope(scope, websiteId), userId: scope.userId },
    select: { keywordId: true },
    take: maxKeywordsPerSite,
  });
  return { ids: favorites.map((favorite) => favorite.keywordId) };
}

export async function setKeywordFavorite(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  favorite: boolean,
) {
  await requireSite(tx, scope, websiteId);
  await keywordRow(tx, scope, websiteId, id);
  const key = {
    ...websiteScope(scope, websiteId),
    keywordId: id,
    userId: scope.userId,
  };
  if (favorite)
    await tx.seoKeywordFavorite.createMany({
      data: [key],
      skipDuplicates: true,
    });
  else await tx.seoKeywordFavorite.deleteMany({ where: key });
  return { id, favorite };
}
