import {
  scoped,
  type DbTx,
  type Prisma,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SchedulerContribution } from "../../platform/jobs/types.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  type CompetitiveResearchQuery,
  type NativeCompetitiveRequest,
  type StoredCompetitiveRequest,
  type TrackingSave,
  type TrackingTerms,
  competitiveCapabilities,
  storedCompetitiveRequest,
  trackingTerms,
} from "./competitive-contract.ts";
import {
  bindSiteRank,
  competitiveKey,
  digestTerms,
  rankContext,
  rankProviderInput,
  saveDiscoveredCompetitors,
  saveRankObservation,
  trackingRow,
  trackingView,
} from "./competitive-store.ts";
import {
  assertSeoCapacity,
  researchEvidenceDays,
  seoLicense,
} from "./seo-licensing.ts";
import { requireSeoAccess } from "./gate.ts";
import { currentSeoActor, seoSite, seoTenant } from "./intelligence-store.ts";
import { keywordConnection } from "./keyword-provider-settings.ts";
import { keywordKey, keywordObservationDays } from "./keyword-store.ts";
import {
  assertSeoProviderPrice,
  enqueuePaidResearch,
  type PaidResearchRow,
} from "./paid-research-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  DATAFORSEO,
  dataForSeoSerpCountryCodes,
  SeoKeywordProviderError,
  seoCompetitiveProvider,
  type SeoCompetitiveCapability,
  type SeoCompetitiveResult,
  type SeoSerpResult,
  type SeoCompetitorInput,
  type SeoSerpInput,
} from "./provider/index.ts";

const hour = 3_600_000;
const maxTracks = 500;
const day = 24 * hour;
const resultRetentionDays = 30;
const provider = () => {
  const adapter = seoCompetitiveProvider(DATAFORSEO);
  if (!adapter)
    throw new DomainError("SEO_COMPETITIVE_PROVIDER_UNAVAILABLE", 409);
  return adapter;
};
type Approval = { approvedEstimateMicros: number; quoteBinding: string };
type RunApproval = Approval & { idempotencyKey: string };

type RequestContext = {
  siteUrl: string;
  capability: SeoCompetitiveCapability;
  providerInput: SeoSerpInput | SeoCompetitorInput;
  terms: TrackingTerms | null;
};
function estimate(context: RequestContext) {
  try {
    return provider().estimateCostMicros(
      context.capability,
      context.providerInput,
    );
  } catch (error) {
    if (error instanceof SeoKeywordProviderError)
      throw new DomainError(error.code, 400);
    throw error;
  }
}
async function bindQuote(tx: DbTx, scope: Scope, context: RequestContext) {
  const estimateMicros = estimate(context);
  const adapter = provider();
  const connection = await keywordConnection(tx, scope);
  await assertSeoProviderPrice(
    tx,
    scope,
    adapter.id,
    connection.id,
    adapter.pricingVersion,
  );
  const quoteBinding = digestTerms([
    adapter.id,
    adapter.pricingVersion,
    connection.id,
    connection.version,
    context.siteUrl,
    context.capability,
    context.providerInput,
    context.terms,
  ]);
  const { domains, ...search } = context.providerInput as SeoSerpInput;
  const review =
    "keyword" in context.providerInput
      ? {
          ...search,
          ...(domains?.length
            ? { domain: domains[0], competitors: domains.slice(1) }
            : {}),
        }
      : context.providerInput;
  return {
    provider: adapter.id,
    pricingVersion: adapter.pricingVersion,
    capability: context.capability,
    estimatedCostMicros: estimateMicros,
    quoteBinding,
    connection,
    review: {
      ...review,
      ...(context.terms
        ? {
            intervalHours: context.terms.intervalHours,
            maxCostMicros: context.terms.maxCostMicros ?? estimateMicros,
          }
        : {}),
    },
  };
}
type Quote = Awaited<ReturnType<typeof bindQuote>>;
function publicQuote({ connection: _connection, ...quote }: Quote) {
  return quote;
}
function assertQuote(quote: Quote, approval: Partial<Approval>) {
  if (
    quote.estimatedCostMicros !== approval.approvedEstimateMicros ||
    quote.quoteBinding !== approval.quoteBinding
  )
    throw new DomainError("SEO_KEYWORD_ESTIMATE_CHANGED", 409);
}
const trackingConfig = (terms: TrackingTerms): TrackingTerms => ({
  ...rankContext(terms),
  keywordId: terms.keywordId,
  intervalHours: terms.intervalHours,
  competitorIds: [...new Set(terms.competitorIds)].sort(),
  maxCostMicros: terms.maxCostMicros ?? null,
});

async function rankRequest(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  terms: TrackingTerms,
): Promise<RequestContext> {
  const limits = seoLicense(
    await requireSeoAccess(tx, scope, SEO_MANAGE, "professional"),
  ).limits;
  if (terms.intervalHours < (limits.minTrackingIntervalHours ?? 0))
    throw new DomainError("SEO_LICENSE_TRACKING_INTERVAL", 409);
  if (limits.trackedKeywords !== null)
    assertSeoCapacity(
      limits.trackedKeywords,
      await tx.seoKeyword.count({
        where: {
          ...seoTenant(scope),
          stage: "tracked",
          status: "active",
          website: { archivedAt: null },
        },
      }),
      0,
    );
  const site = await seoSite(tx, scope, websiteId);
  const config = trackingConfig(terms);
  return {
    siteUrl: site.url,
    capability: "rankTracking",
    providerInput: await rankProviderInput(tx, scope, websiteId, config),
    terms: config,
  };
}

async function nativeRequest(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  raw: NativeCompetitiveRequest,
): Promise<RequestContext> {
  const site = await seoSite(tx, scope, websiteId);
  if (raw.capability === "serpAnalysis") {
    const { country, language, keyword, engine, device, depth } = raw.input;
    const location = raw.input.location ?? dataForSeoSerpCountryCodes[country];
    return {
      siteUrl: site.url,
      capability: raw.capability,
      terms: null,
      providerInput: {
        country,
        language,
        keyword,
        engine,
        device,
        ...(location === undefined ? {} : { location }),
        depth,
      },
    };
  }
  const { country, language, mode, limit, competitorId } = raw.input;
  if ((mode !== "discover") !== Boolean(competitorId))
    throw new DomainError("SEO_COMPETITOR_CONTEXT_REQUIRED", 400);
  const competitor = competitorId
    ? await tx.seoCompetitor.findFirst({
        where: {
          ...competitiveKey(scope, websiteId),
          id: competitorId,
          country,
          language,
          status: "active",
        },
        select: { domain: true },
      })
    : null;
  if (competitorId && !competitor)
    throw new DomainError("SEO_COMPETITOR_NOT_AVAILABLE", 404);
  return {
    siteUrl: site.url,
    capability: raw.capability,
    terms: null,
    providerInput: {
      country,
      language,
      mode,
      limit,
      domain: new URL(site.url).hostname,
      ...(competitor ? { competitor: competitor.domain } : {}),
    },
  };
}

export async function estimateTracking(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  terms: TrackingTerms,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  return publicQuote(
    await bindQuote(tx, scope, await rankRequest(tx, scope, websiteId, terms)),
  );
}
export async function estimateStoredTracking(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  return estimateTracking(
    tx,
    scope,
    websiteId,
    trackingTerms.parse((await trackingRow(tx, scope, websiteId, id)).terms),
  );
}

export async function saveTracking(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: TrackingSave,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const { id, enabled, approvedEstimateMicros, quoteBinding, ...raw } = input;
  const terms = trackingConfig(raw);
  const context = await rankRequest(tx, scope, websiteId, terms);
  const quoted = enabled ? await bindQuote(tx, scope, context) : null;
  if (quoted) assertQuote(quoted, { approvedEstimateMicros, quoteBinding });
  const expected = quoted?.estimatedCostMicros ?? estimate(context);
  const maxCostMicros = terms.maxCostMicros ?? expected;
  if (maxCostMicros < expected)
    throw new DomainError("SEO_TRACKING_PRICE_LIMIT", 400);
  const key = competitiveKey(scope, websiteId);
  const contextKey = digestTerms(rankContext(terms));
  const existing = id ? await trackingRow(tx, scope, websiteId, id) : null;
  if (existing && existing.keywordId !== terms.keywordId)
    throw new DomainError("SEO_TRACKING_KEYWORD_IMMUTABLE", 409);
  if (
    await tx.seoRankTracking.findFirst({
      where: {
        ...key,
        keywordId: terms.keywordId,
        contextKey,
        ...(id ? { id: { not: id } } : {}),
      },
      select: { id: true },
    })
  )
    throw new DomainError("SEO_TRACKING_ALREADY_EXISTS", 409);
  if (!id && (await tx.seoRankTracking.count({ where: key })) >= maxTracks)
    throw new DomainError("SEO_TRACKING_LIMIT", 409);
  const values = {
    terms,
    contextKey,
    enabled,
    maxCostMicros,
    quoteBinding: quoted?.quoteBinding ?? null,
    ownerId: scope.userId,
    nextRunAt: enabled ? new Date() : null,
    lastErrorCode: null,
  };
  const include = { keyword: { select: { keyword: true } } } as const;
  const row = existing
    ? await tx.seoRankTracking.update({
        where: { id: existing.id },
        include,
        data: { ...values, revision: { increment: 1 } },
      })
    : await tx.seoRankTracking.create({
        include,
        data: { ...key, ...values, keywordId: terms.keywordId },
      });
  await audit(tx, scope, "seo.rank_tracking_saved", websiteId, {
    trackingId: row.id,
    revision: row.revision,
    enabled: row.enabled,
    approvedEstimateMicros: quoted?.estimatedCostMicros,
  });
  return trackingView(row);
}

export async function setTrackingState(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  enabled: boolean,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  await seoSite(tx, scope, websiteId);
  const row = await trackingRow(tx, scope, websiteId, id);
  if (row.enabled === enabled) return trackingView(row);
  if (enabled) {
    if (row.ownerId !== scope.userId)
      throw new DomainError("SEO_TRACKING_REAPPROVAL_REQUIRED", 409);
    const quote = await bindQuote(
      tx,
      scope,
      await rankRequest(tx, scope, websiteId, trackingTerms.parse(row.terms)),
    );
    validateStandingApproval(row, quote);
  }
  const saved = await tx.seoRankTracking.update({
    where: { id },
    include: { keyword: { select: { keyword: true } } },
    data: {
      enabled,
      nextRunAt: enabled ? new Date() : null,
      lastErrorCode: null,
      revision: { increment: 1 },
    },
  });
  await audit(tx, scope, "seo.rank_tracking_state", websiteId, {
    trackingId: id,
    enabled,
  });
  return trackingView(saved);
}

function validateStandingApproval(
  row: { quoteBinding: string | null; maxCostMicros: number | null },
  quote: Quote,
) {
  if (
    row.quoteBinding !== quote.quoteBinding ||
    !row.maxCostMicros ||
    quote.estimatedCostMicros > row.maxCostMicros
  )
    throw new DomainError("SEO_TRACKING_REAPPROVAL_REQUIRED", 409);
}

function paidHash(quote: Quote, stored: StoredCompetitiveRequest) {
  return "trackingId" in stored
    ? digestTerms([
        quote.quoteBinding,
        stored.trackingId,
        stored.revision,
        stored.scheduled,
      ])
    : quote.quoteBinding;
}
function enqueueCompetitive(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  quote: Quote,
  input: StoredCompetitiveRequest,
  idempotencyKey: string,
) {
  return enqueuePaidResearch(tx, scope, websiteId, {
    provider: quote.provider,
    pricingVersion: quote.pricingVersion,
    capability: quote.capability,
    connectionId: quote.connection.id,
    credentialVersion: quote.connection.version,
    estimatedCostMicros: quote.estimatedCostMicros,
    requestHash: paidHash(quote, input),
    input,
    idempotencyKey,
    cacheTtlMs:
      quote.capability === "rankTracking"
        ? 0
        : quote.capability === "serpAnalysis"
          ? 15 * 60_000
          : 24 * hour,
  });
}

export async function runTracking(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  approval: RunApproval,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const row = await trackingRow(tx, scope, websiteId, id);
  const quote = await bindQuote(
    tx,
    scope,
    await rankRequest(tx, scope, websiteId, trackingTerms.parse(row.terms)),
  );
  assertQuote(quote, approval);
  return enqueueCompetitive(
    tx,
    scope,
    websiteId,
    quote,
    { trackingId: id, revision: row.revision, scheduled: false },
    approval.idempotencyKey,
  );
}

export async function estimateCompetitiveResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: NativeCompetitiveRequest,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  return publicQuote(
    await bindQuote(
      tx,
      scope,
      await nativeRequest(tx, scope, websiteId, input),
    ),
  );
}

export async function requestCompetitiveResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  request: NativeCompetitiveRequest,
  approval: RunApproval,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const quote = await bindQuote(
    tx,
    scope,
    await nativeRequest(tx, scope, websiteId, request),
  );
  assertQuote(quote, approval);
  return enqueueCompetitive(
    tx,
    scope,
    websiteId,
    quote,
    { request },
    approval.idempotencyKey,
  );
}

function researchSummary(row: PaidResearchRow, canManage: boolean) {
  return {
    id: row.id,
    status: row.status,
    capability: row.capability,
    provider: row.provider,
    observedAt: row.observedAt,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
    estimatedCostMicros: canManage ? row.estimatedCostMicros : null,
    actualCostMicros: canManage ? row.actualCostMicros : null,
    projectionPending: row.projectionPending,
    errorCode: row.errorCode,
  };
}
export async function listCompetitiveResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: CompetitiveResearchQuery,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  const where = {
    ...competitiveKey(scope, websiteId),
    capability: query.capability ?? { in: [...competitiveCapabilities] },
  };
  const [results, total] = await Promise.all([
    tx.seoKeywordResearch.findMany({
      where,
      take: query.limit,
      skip: query.offset,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    tx.seoKeywordResearch.count({ where }),
  ]);
  return {
    items: results.map((row) =>
      researchSummary(row, can(moduleScope(scope, "seo"), SEO_MANAGE)),
    ),
    total,
  };
}

export async function getCompetitiveResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const entitlement = await requireSeoAccess(
    tx,
    scope,
    SEO_READ,
    "professional",
  );
  await seoSite(tx, scope, websiteId);
  const row = await tx.seoKeywordResearch.findFirst({
    where: {
      ...competitiveKey(scope, websiteId),
      id,
      capability: { in: [...competitiveCapabilities] },
    },
  });
  if (!row) throw new DomainError("SEO_COMPETITIVE_RESEARCH_NOT_FOUND", 404);
  const days = researchEvidenceDays(entitlement, resultRetentionDays);
  const cutoff = new Date(Date.now() - days * day);
  const result =
    days > 0 &&
    row.status === "succeeded" &&
    row.observedAt &&
    +row.observedAt >= +cutoff &&
    !Array.isArray(row.result)
      ? (row.result as unknown as SeoCompetitiveResult)
      : null;
  const previous = result
    ? await tx.seoKeywordResearch.findFirst({
        where: {
          ...competitiveKey(scope, websiteId),
          requestHash: row.requestHash,
          status: "succeeded",
          observedAt: {
            gte: cutoff,
            lt: row.observedAt!,
          },
        },
        orderBy: [{ observedAt: "desc" }, { id: "desc" }],
      })
    : null;
  const before =
    previous?.result && !Array.isArray(previous.result)
      ? (previous.result as unknown as SeoCompetitiveResult)
      : null;
  const insights =
    result?.kind === "keywords" && result.mode === "exclusive"
      ? await contentGapInsights(tx, scope, websiteId, result)
      : null;
  const canManage = can(moduleScope(scope, "seo"), SEO_MANAGE);
  return {
    ...researchSummary(row, canManage),
    result:
      result && !canManage ? { ...result, actualCostMicros: null } : result,
    comparison: compareResearch(before, result),
    insights,
  };
}

async function contentGapInsights(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  result: Extract<SeoCompetitiveResult, { kind: "keywords" }>,
) {
  const keys = result.items.map(({ keyword }) => keywordKey(keyword));
  const owned = await tx.seoKeyword.findMany({
    where: {
      ...competitiveKey(scope, websiteId),
      country: result.country,
      language: result.language,
      status: "active",
      normalized: { in: keys },
    },
    select: { normalized: true, landingPages: true },
  });
  const mapped = new Set(
    owned
      .filter(
        ({ landingPages }) =>
          Array.isArray(landingPages) && landingPages.length,
      )
      .map(({ normalized }) => normalized),
  );
  return {
    evaluatedTerms: keys.length,
    unmappedContentGapCount: result.items.filter(
      (item) =>
        item.ownPosition === null &&
        item.competitorPosition !== null &&
        !mapped.has(keywordKey(item.keyword)),
    ).length,
    classification: "provider_exclusive_and_no_active_mapping" as const,
  };
}

async function savedIntent(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: SeoSerpInput,
) {
  const entitlement = await requireSeoAccess(
    tx,
    scope,
    SEO_MANAGE,
    "professional",
  );
  const days = researchEvidenceDays(entitlement, keywordObservationDays);
  const keyword = await tx.seoKeyword.findFirst({
    where: {
      ...competitiveKey(scope, websiteId),
      status: "active",
      normalized: keywordKey(input.keyword),
      country: input.country,
      language: input.language,
    },
    select: {
      intent: true,
      updatedAt: true,
      measurements: {
        where: {
          observedAt: {
            gte: new Date(Date.now() - days * day),
          },
        },
        orderBy: [{ observedAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { data: true, provider: true, observedAt: true },
      },
    },
  });
  if (!keyword) return null;
  const measurement = keyword.measurements[0];
  const value =
    keyword.intent ??
    (measurement?.data as { intent?: string } | undefined)?.intent;
  if (
    value !== "commercial" &&
    value !== "informational" &&
    value !== "navigational" &&
    value !== "transactional"
  )
    return null;
  return {
    value: value as NonNullable<SeoSerpResult["intent"]>,
    source: keyword.intent ? "keyword_strategy" : measurement!.provider,
    observedAt: (keyword.intent
      ? keyword.updatedAt
      : measurement!.observedAt
    ).toISOString(),
  };
}

function compareResearch(
  before: SeoCompetitiveResult | null,
  after: SeoCompetitiveResult | null,
) {
  if (!before || !after || before.kind !== after.kind) return null;
  if (before.kind === "serp" && after.kind === "serp") {
    const depth = Math.min(before.verifiedDepth ?? 0, after.verifiedDepth ?? 0);
    if (depth < 1) return null;
    const positions = (result: typeof after) =>
      new Map(
        result.results.flatMap((entry) =>
          entry.url &&
          entry.organicPosition !== null &&
          entry.organicPosition <= depth
            ? [[entry.url, entry.organicPosition] as const]
            : [],
        ),
      );
    const left = positions(before);
    const right = positions(after);
    const entered = [...right.keys()].filter((url) => !left.has(url));
    const exited = [...left.keys()].filter((url) => !right.has(url));
    const moved = [...right].flatMap(([url, position]) => {
      const previousPosition = left.get(url);
      return previousPosition === undefined || previousPosition === position
        ? []
        : [{ url, previousPosition, position }];
    });
    const featureCoverage = depth >= before.depth && depth >= after.depth;
    return {
      kind: "serp" as const,
      comparedAt: before.observedAt,
      depth,
      entered,
      exited,
      moved,
      featuresAdded: featureCoverage
        ? after.features.filter((feature) => !before.features.includes(feature))
        : [],
      featuresRemoved: featureCoverage
        ? before.features.filter((feature) => !after.features.includes(feature))
        : [],
      featureCoverage,
    };
  }
  if (before.kind === "competitors" && after.kind === "competitors") {
    const left = new Map(before.items.map((row) => [row.domain, row]));
    return {
      kind: "competitors" as const,
      comparedAt: before.observedAt,
      moves: after.items.flatMap((row) => {
        const previous = left.get(row.domain);
        return previous
          ? [
              {
                domain: row.domain,
                previousRankingKeywords: previous.rankingKeywords,
                rankingKeywords: row.rankingKeywords,
                previousEstimatedTraffic: previous.estimatedTraffic,
                estimatedTraffic: row.estimatedTraffic,
              },
            ]
          : [];
      }),
    };
  }
  return null;
}

export async function prepareCompetitiveExecution(
  tx: DbTx,
  scope: Scope,
  row: PaidResearchRow,
) {
  const stored = storedCompetitiveRequest.parse(row.input);
  const track =
    "trackingId" in stored
      ? await trackingRow(tx, scope, row.websiteId, stored.trackingId)
      : null;
  if (
    track &&
    "trackingId" in stored &&
    (track.revision !== stored.revision ||
      (stored.scheduled && (!track.enabled || track.ownerId !== row.actorId)))
  )
    throw new DomainError("SEO_TRACKING_REAPPROVAL_REQUIRED", 409);
  const context =
    "request" in stored
      ? await nativeRequest(tx, scope, row.websiteId, stored.request)
      : await rankRequest(
          tx,
          scope,
          row.websiteId,
          trackingTerms.parse(track!.terms),
        );
  const quote = await bindQuote(tx, scope, context);
  if (track && "trackingId" in stored && stored.scheduled)
    validateStandingApproval(track, quote);
  if (
    row.provider !== quote.provider ||
    row.capability !== quote.capability ||
    row.pricingVersion !== quote.pricingVersion ||
    row.requestHash !== paidHash(quote, stored) ||
    row.estimatedCostMicros !== quote.estimatedCostMicros
  )
    throw new DomainError("SEO_KEYWORD_ESTIMATE_CHANGED", 409);
  const connection = await keywordConnection(tx, scope, true);
  if (
    !connection.credentials ||
    connection.id !== row.connectionId ||
    connection.version !== row.credentialVersion
  )
    throw new DomainError("SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED", 409);
  const intent =
    "keyword" in context.providerInput
      ? await savedIntent(tx, scope, row.websiteId, context.providerInput)
      : null;
  const credentials = connection.credentials;
  return {
    async execute() {
      const result = await provider().execute(
        context.capability,
        context.providerInput,
        credentials,
        row.id,
      );
      const ranked =
        track && result.kind === "serp"
          ? bindSiteRank(result, context.siteUrl)
          : result;
      const receipt =
        intent && ranked.kind === "serp"
          ? {
              ...ranked,
              intent: intent.value,
              intentEvidence: {
                source: intent.source,
                observedAt: intent.observedAt,
              },
            }
          : ranked;
      return { receipt, data: receipt as unknown as Prisma.InputJsonValue };
    },
    needsProjection:
      track !== null ||
      (context.capability === "competitorIntelligence" &&
        (context.providerInput as SeoCompetitorInput).mode === "discover"),
  };
}

export async function projectCompetitiveResult(scope: Scope, id: string) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const row = await tx.seoKeywordResearch.findFirst({
      where: {
        ...seoTenant(scope),
        id,
        status: "succeeded",
        projectionPending: true,
        website: { archivedAt: null, project: { paused: false } },
      },
    });
    if (!row) return;
    const entitlement = await currentSeoActor(scope)
      .then((actor) => requireSeoAccess(tx, actor, SEO_MANAGE, "professional"))
      .catch((error: unknown) => {
        if (error instanceof DomainError && [403, 404].includes(error.status))
          return null;
        throw error;
      });
    const days = entitlement
      ? researchEvidenceDays(entitlement, resultRetentionDays)
      : 0;
    if (
      days === 0 ||
      !row.observedAt ||
      +row.observedAt < Date.now() - days * day
    ) {
      await tx.seoKeywordResearch.update({
        where: { id },
        data: { projectionPending: false, projectionRetryAt: null },
      });
      return;
    }
    const receipt = row.result as unknown as SeoCompetitiveResult | null;
    const stored = storedCompetitiveRequest.safeParse(row.input);
    if (
      receipt?.kind === "serp" &&
      stored.success &&
      "trackingId" in stored.data
    ) {
      const tracking = await tx.seoRankTracking.findFirst({
        where: {
          ...competitiveKey(scope, row.websiteId),
          id: stored.data.trackingId,
        },
      });
      if (tracking) {
        const {
          keyword,
          country,
          language,
          engine,
          device,
          depth,
          location,
          rankings,
        } = receipt;
        await saveRankObservation(
          tx,
          scope,
          row.websiteId,
          id,
          tracking,
          {
            keyword,
            country,
            language,
            engine,
            device,
            depth,
            location,
            domains: rankings.map(({ domain }) => domain),
          },
          row.provider,
          receipt,
        );
      }
    } else if (receipt?.kind === "competitors") {
      await saveDiscoveredCompetitors(tx, scope, row.websiteId, receipt);
    }
    await tx.seoKeywordResearch.update({
      where: { id },
      data: { projectionPending: false, projectionRetryAt: null },
    });
  });
}

export async function recoverCompetitiveProjections(scope: Scope) {
  const tenant = seoTenant(scope);
  const now = new Date();
  const pending = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    tx.seoKeywordResearch.findMany({
      where: {
        ...tenant,
        status: "succeeded",
        projectionPending: true,
        website: { archivedAt: null, project: { paused: false } },
        OR: [{ projectionRetryAt: null }, { projectionRetryAt: { lte: now } }],
      },
      orderBy: [{ finishedAt: "asc" }, { id: "asc" }],
      take: 8,
      select: { id: true, actorId: true },
    }),
  );
  for (const { id, actorId } of pending) {
    await projectCompetitiveResult({ ...scope, userId: actorId }, id).catch(
      async () => {
        // A broken projection must not prevent later confirmed results from being processed.
        await scoped(scope.workspaceId, scope.projectId, async (tx) => {
          await tx.seoKeywordResearch.updateMany({
            where: { ...tenant, id, projectionPending: true },
            data: { projectionRetryAt: new Date(+now + 5 * 60_000) },
          });
        }).catch(() => undefined);
      },
    );
  }
}

function slotId(id: string, revision: number, at: Date) {
  const value = digestTerms([id, revision, at.toISOString()]);
  return (
    value.slice(0, 8) +
    "-" +
    value.slice(8, 12) +
    "-4" +
    value.slice(13, 16) +
    "-8" +
    value.slice(17, 20) +
    "-" +
    value.slice(20, 32)
  );
}

export const competitiveScheduler: SchedulerContribution = {
  async sweep(tx, worker, at) {
    const project = await tx.project.findUnique({
      where: { id: worker.projectId },
      select: { paused: true },
    });
    if (!project || project.paused) return { queued: 0 };
    const due = await tx.seoRankTracking.findMany({
      where: { ...seoTenant(worker), enabled: true, nextRunAt: { lte: at } },
      take: 8,
      orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
    });
    let queued = 0;
    for (const row of due) {
      const terms = trackingTerms.parse(row.terms);
      const slot = row.nextRunAt!;
      const interval = terms.intervalHours * hour;
      const next = new Date(
        +slot + (1 + Math.floor((+at - +slot) / interval)) * interval,
      );
      try {
        const scope = await currentSeoActor({ ...worker, userId: row.ownerId });
        await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
        const quote = await bindQuote(
          tx,
          scope,
          await rankRequest(tx, scope, row.websiteId, terms),
        );
        validateStandingApproval(row, quote);
        await enqueueCompetitive(
          tx,
          scope,
          row.websiteId,
          quote,
          {
            trackingId: row.id,
            revision: row.revision,
            scheduled: true,
          },
          slotId(row.id, row.revision, slot),
        );
        await tx.seoRankTracking.update({
          where: { id: row.id },
          data: { nextRunAt: next, lastErrorCode: null },
        });
        queued++;
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        const retry = error.code === "SEO_KEYWORD_RESEARCH_QUEUE_LIMIT";
        await tx.seoRankTracking.update({
          where: { id: row.id },
          data: {
            enabled: retry,
            nextRunAt: retry ? new Date(+at + 60_000) : null,
            lastErrorCode: error.code,
          },
        });
      }
    }
    return { queued };
  },
  async nextDueAt(tx, scope) {
    return (
      (
        await tx.seoRankTracking.findFirst({
          where: { ...seoTenant(scope), enabled: true },
          orderBy: { nextRunAt: "asc" },
          select: { nextRunAt: true },
        })
      )?.nextRunAt ?? null
    );
  },
};
