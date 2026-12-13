import { createHash } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  type CompetitorQuery,
  type CompetitorWrite,
  type RankHistoryQuery,
  type TrackingTerms,
  providerDomain,
  trackingTerms,
} from "./competitive-contract.ts";
import { assertSeoCapacity, researchEvidenceDays, seoLicense } from "./seo-licensing.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSite, seoTenant } from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  dataForSeoSerpCountryCodes,
  type SeoCompetitiveResult,
  type SeoSerpInput,
} from "./provider/index.ts";

export const rankRetentionDays = 400;
export const competitiveKey = (scope: Scope, websiteId: string) => ({
  ...seoTenant(scope),
  websiteId,
});
export const digestTerms = (terms: unknown) =>
  createHash("sha256").update(JSON.stringify(terms)).digest("hex");
type TrackingRow = Awaited<
  ReturnType<DbTx["seoRankTracking"]["findFirstOrThrow"]>
>;
type RankEvidence = Extract<SeoCompetitiveResult, { kind: "serp" }>;
type RankPayload = Pick<RankEvidence, "features" | "rankings"> & {
  context: Omit<SeoSerpInput, "domains" | "keyword">;
  contextKey: string;
  provider: string;
  observedDepth: number | null;
  verifiedDepth: number | null;
  sourceUpdatedAt: string | null;
  previousObservedAt: string | null;
};

export function rankContext(terms: TrackingTerms) {
  const { country, language, engine, device, depth, location } = terms;
  const resolved = location ?? dataForSeoSerpCountryCodes[country];
  return {
    country,
    language,
    engine,
    device,
    depth,
    ...(resolved === undefined ? {} : { location: resolved }),
  };
}

export async function activeRankKeyword(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const keyword = await tx.seoKeyword.findFirst({
    where: { ...competitiveKey(scope, websiteId), id },
    select: {
      id: true,
      keyword: true,
      country: true,
      language: true,
      status: true,
      stage: true,
    },
  });
  if (!keyword) throw new DomainError("SEO_KEYWORD_NOT_FOUND", 404);
  if (keyword.status !== "active" || keyword.stage !== "tracked")
    throw new DomainError("SEO_TRACKED_KEYWORD_REQUIRED", 409);
  return keyword;
}

export async function rankProviderInput(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  terms: TrackingTerms,
): Promise<SeoSerpInput> {
  const key = competitiveKey(scope, websiteId);
  const ownDomain = new URL((await seoSite(tx, scope, websiteId)).url).hostname;
  const keyword = await activeRankKeyword(
    tx,
    scope,
    websiteId,
    terms.keywordId,
  );
  const ids = [...new Set(terms.competitorIds)];
  const competitors = await tx.seoCompetitor.findMany({
    where: {
      ...key,
      id: { in: ids },
      status: "active",
      country: terms.country,
      language: terms.language,
    },
    select: { domain: true },
    orderBy: { domain: "asc" },
  });
  if (ids.length !== competitors.length)
    throw new DomainError("SEO_COMPETITOR_NOT_AVAILABLE", 404);
  return {
    ...rankContext(terms),
    keyword: keyword.keyword,
    domains: [ownDomain, ...competitors.map((row) => row.domain)],
  };
}

export async function trackingRow(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const row = await tx.seoRankTracking.findFirst({
    where: { ...competitiveKey(scope, websiteId), id },
    include: { keyword: { select: { keyword: true } } },
  });
  if (!row) throw new DomainError("SEO_TRACKING_NOT_FOUND", 404);
  return row;
}

export function trackingView(
  row: TrackingRow & { keyword: { keyword: string } },
) {
  const { maxCostMicros: _storedMaximum, ...terms } = trackingTerms.parse(
    row.terms,
  );
  return {
    ...terms,
    id: row.id,
    keyword: row.keyword.keyword,
    enabled: row.enabled,
    revision: row.revision,
    nextRunAt: row.nextRunAt,
    maxCostMicros: row.maxCostMicros,
    lastErrorCode: row.lastErrorCode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listTracking(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  page: { limit: number; offset: number },
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  const where = competitiveKey(scope, websiteId);
  const [rows, total] = await Promise.all([
    tx.seoRankTracking.findMany({
      where,
      take: page.limit,
      skip: page.offset,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { keyword: { select: { keyword: true } } },
    }),
    tx.seoRankTracking.count({ where }),
  ]);
  return { items: rows.map(trackingView), total };
}

export async function listCompetitors(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: CompetitorQuery,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  const where = {
    ...competitiveKey(scope, websiteId),
    country: query.country,
    language: query.language,
    status: query.status,
  };
  const [rows, total] = await Promise.all([
    tx.seoCompetitor.findMany({
      where,
      take: query.limit,
      skip: query.offset,
      orderBy: [{ status: "asc" }, { domain: "asc" }, { id: "asc" }],
      select: {
        id: true,
        domain: true,
        name: true,
        country: true,
        language: true,
        status: true,
        source: true,
        evidence: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    tx.seoCompetitor.count({ where }),
  ]);
  return { items: rows, total };
}

export async function saveCompetitor(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: CompetitorWrite,
) {
  const rights = await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const hostKey = (value: string) => value.replace(/^www\./, "");
  const domain = hostKey(input.domain);
  if (domain === hostKey(new URL(site.url).hostname))
    throw new DomainError("SEO_COMPETITOR_OWN_DOMAIN", 400);
  const key = competitiveKey(scope, websiteId);
  const { id, ...fields } = input;
  const competitor = id
    ? await tx.seoCompetitor.findFirst({ where: { ...key, id } })
    : null;
  if (id && !competitor) throw new DomainError("SEO_COMPETITOR_NOT_FOUND", 404);
  const duplicate = await tx.seoCompetitor.findFirst({
    where: { ...key, domain, country: input.country, language: input.language },
  });
  if (duplicate && duplicate.id !== id)
    throw new DomainError("SEO_COMPETITOR_ALREADY_EXISTS", 409);
  if (!id && (await tx.seoCompetitor.count({ where: key })) >= 500)
    throw new DomainError("SEO_COMPETITOR_LIMIT", 409);
  const limit = seoLicense(rights).limits.competitors;
  if (limit !== null && fields.status === "active" && competitor?.status !== "active") {
    assertSeoCapacity(limit, await tx.seoCompetitor.count({
      where: { ...seoTenant(scope), status: "active", website: { archivedAt: null } },
    }));
  }
  const saved = competitor
    ? await tx.seoCompetitor.update({
        where: { id: competitor.id },
        data: { ...fields, domain },
      })
    : await tx.seoCompetitor.create({
        data: { ...key, ...fields, domain, source: "manual" },
      });
  await audit(tx, scope, "seo.competitor_saved", websiteId, {
    competitorId: saved.id,
    status: saved.status,
  });
  return {
    id: saved.id,
    domain: saved.domain,
    name: saved.name,
    country: saved.country,
    language: saved.language,
    status: saved.status,
    source: saved.source,
    evidence: saved.evidence,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
  };
}

export async function saveDiscoveredCompetitors(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  evidence: SeoCompetitiveResult,
) {
  if (evidence.kind !== "competitors") return;
  const key = competitiveKey(scope, websiteId);
  const room = 500 - (await tx.seoCompetitor.count({ where: key }));
  if (room <= 0) return;
  const rows = evidence.items
    .flatMap((item) => {
      const domain = providerDomain.safeParse(
        item.domain.replace(/^www\./, ""),
      );
      if (
        !domain.success ||
        domain.data === evidence.domain.replace(/^www\./, "")
      )
        return [];
      return [
        {
          ...key,
          domain: domain.data,
          country: evidence.country,
          language: evidence.language,
          status: "suggested",
          source: "dataforseo",
          evidence: {
            observedAt: evidence.observedAt,
            sharedKeywords: item.sharedKeywords,
          },
        },
      ];
    })
    .slice(0, room);
  if (rows.length)
    await tx.seoCompetitor.createMany({ data: rows, skipDuplicates: true });
}

function observationView(row: {
  id: string;
  trackingId: string;
  keyword: string;
  position: number | null;
  previousPosition: number | null;
  url: string | null;
  observedAt: Date;
  payload: unknown;
}) {
  const {
    id,
    trackingId,
    keyword,
    position,
    previousPosition,
    url,
    observedAt,
  } = row;
  const evidence = row.payload as RankPayload;
  const comparable = evidence.previousObservedAt !== null;
  return {
    id,
    trackingId,
    keyword,
    position,
    previousPosition,
    url,
    observedAt,
    ...evidence,
    comparable,
    delta:
      position === null || previousPosition === null
        ? null
        : previousPosition - position,
    top: Object.fromEntries(
      [3, 10, 20, 100].map((threshold) => [
        "top" + threshold,
        position === null && (evidence.verifiedDepth ?? 0) < threshold
          ? null
          : position !== null
            ? position <= threshold
            : false,
      ]),
    ),
  };
}

export async function listRankHistory(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: RankHistoryQuery,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  const competitor = query.competitorId
    ? await tx.seoCompetitor.findFirst({
        where: { ...competitiveKey(scope, websiteId), id: query.competitorId },
        select: { domain: true },
      })
    : null;
  if (query.competitorId && !competitor)
    throw new DomainError("SEO_COMPETITOR_NOT_FOUND", 404);
  const where = {
    ...competitiveKey(scope, websiteId),
    ...(competitor
      ? {
          payload: {
            path: ["rankings"],
            array_contains: [{ domain: competitor.domain }],
          },
        }
      : {}),
    trackingId: query.trackingId,
    url: query.url,
    observedAt: { gte: new Date(Date.now() - researchEvidenceDays(entitlement, rankRetentionDays) * 86_400_000) },
  };
  const [rows, total] = await Promise.all([
    tx.seoRankObservation.findMany({
      where,
      take: query.limit,
      skip: query.offset,
      orderBy: [{ observedAt: "desc" }, { id: "desc" }],
    }),
    tx.seoRankObservation.count({ where }),
  ]);
  return { items: rows.map(observationView), total };
}

export async function rankSummary(tx: DbTx, scope: Scope, websiteId: string) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  const rows = await tx.$queryRaw<
    { position: number | null; verifiedDepth: number | null }[]
  >`
    SELECT DISTINCT ON (o."trackingId") o.position, (o.payload->>'verifiedDepth')::int AS "verifiedDepth"
    FROM "SeoRankObservation" o
    JOIN "SeoRankTracking" t ON t.id = o."trackingId" AND t."workspaceId" = o."workspaceId"
      AND t."projectId" = o."projectId" AND t."websiteId" = o."websiteId"
    WHERE o."workspaceId" = ${scope.workspaceId}::uuid AND o."projectId" = ${scope.projectId}::uuid
      AND o."websiteId" = ${websiteId}::uuid
      AND o."observedAt" >= ${new Date(Date.now() - researchEvidenceDays(entitlement, rankRetentionDays) * 86_400_000)}
      AND o.payload->'context' = (t.terms - 'keywordId' - 'intervalHours' - 'competitorIds' - 'maxCostMicros')
    ORDER BY o."trackingId", o."observedAt" DESC, o.id DESC
  `;
  return {
    measured: rows.length,
    found: rows.filter((row) => row.position !== null).length,
    buckets: [3, 10, 20, 100].map((threshold) => ({
      threshold,
      count: rows.filter(
        (row) => row.position !== null && row.position <= threshold,
      ).length,
      unknown: rows.filter(
        (row) => row.position === null && (row.verifiedDepth ?? 0) < threshold,
      ).length,
    })),
  };
}

export function bindSiteRank(
  result: RankEvidence,
  siteUrl: string,
): RankEvidence {
  const site = new URL(siteUrl);
  const ownDomain = site.hostname.replace(/^www\./, "");
  const basePath = site.pathname.replace(/\/$/, "");
  const candidates = result.results
    .flatMap((entry) => {
      if (!entry.url || entry.organicPosition === null) return [];
      const url = new URL(entry.url);
      const inScope =
        url.hostname.replace(/^www\./, "") === ownDomain &&
        (url.pathname === basePath || url.pathname.startsWith(basePath + "/"));
      return inScope
        ? [{ url: entry.url, position: entry.organicPosition }]
        : [];
    })
    .sort((a, b) => a.position - b.position);
  return {
    ...result,
    rankings: result.rankings.map((row) =>
      row.domain.replace(/^www\./, "") === ownDomain
        ? {
            ...row,
            position: candidates[0]?.position ?? null,
            url: candidates[0]?.url ?? null,
          }
        : row,
    ),
  };
}

export async function saveRankObservation(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  researchId: string,
  track: TrackingRow,
  input: SeoSerpInput,
  provider: string,
  evidence: RankEvidence,
) {
  const where = competitiveKey(scope, websiteId);
  const { keyword, domains, ...context } = input;
  const contextKey = digestTerms([provider, keyword, domains?.[0], context]);
  const observedAt = new Date(evidence.observedAt);
  const ownDomain = domains?.[0]?.replace(/^www\./, "");
  const own = evidence.rankings.find(
    (entry) => entry.domain.replace(/^www\./, "") === ownDomain,
  );
  const position = own?.position ?? null;
  const url = own?.url ?? null;
  const previous = await tx.seoRankObservation.findFirst({
    where: {
      ...where,
      trackingId: track.id,
      contextKey,
      observedAt: { lt: observedAt },
    },
    orderBy: [{ observedAt: "desc" }, { id: "desc" }],
  });
  const result = await tx.seoRankObservation.createMany({
    data: [
      {
        ...where,
        trackingId: track.id,
        researchId,
        contextKey,
        keyword,
        observedAt,
        position,
        url,
        previousPosition: previous?.position ?? null,
        payload: {
          context,
          contextKey,
          provider,
          previousObservedAt: previous?.observedAt.toISOString() ?? null,
          rankings: evidence.rankings,
          features: evidence.features,
          observedDepth: evidence.observedDepth,
          verifiedDepth: evidence.verifiedDepth,
          sourceUpdatedAt: evidence.sourceUpdatedAt,
        } satisfies RankPayload,
      },
    ],
    skipDuplicates: true,
  });
  const last = previous?.position;
  const previousDepth =
    (previous?.payload as RankPayload | null)?.verifiedDepth ?? 0;
  const material =
    previous &&
    (last != null && position != null
      ? Math.abs(position - last) >= 3
      : last != null && position === null
        ? (evidence.verifiedDepth ?? 0) >= last
        : last == null && position != null && previousDepth >= position);
  if (result.count && material) {
    const loss = last != null && (position === null || position > last);
    const language = (
      await tx.project.findUnique({
        where: { id: scope.projectId },
        select: { language: true },
      })
    )?.language;
    await notifyMembers(tx, scope, {
      userIds: [scope.userId],
      kind: loss ? "seo_ranking_loss" : "seo_ranking_gain",
      title:
        language === "de"
          ? "SEO-Ranking hat sich verändert"
          : "SEO ranking changed",
      link: "/p/" + scope.projectId + "/seo/rank-tracking",
      dedupeKey: "seo-rank:" + researchId,
    });
  }
}
