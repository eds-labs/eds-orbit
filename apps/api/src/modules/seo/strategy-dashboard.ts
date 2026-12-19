import { advancedSeoMetrics } from "./advanced-contract.ts";
import { rankStrategyMetrics } from "./strategy-contract.ts";
import { researchEvidenceDays, seoLicense } from "./seo-licensing.ts";
import { z } from "zod";
import { scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  DEFAULT_SEO_PROVIDER,
  currentSeoActor,
  latestSuccessfulSeoSync,
  seoSite,
  seoTenant,
  shiftSeoDay,
} from "./intelligence-store.ts";
import {
  verifiedSeoProperty,
  prepareSeoPropertyProof,
  type KeywordVisibilityProof,
} from "./keyword-visibility.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { strategyPeriod, type StrategyQuality } from "./strategy-evidence.ts";
import { readSeoOutcomeAnalytics } from "./strategy-analytics.ts";

const tracksPayload = z.object({
  previousObservedAt: z.iso.datetime().nullable(),
  verifiedDepth: z.number().nullable(),
  context: z.object({ country: z.string(), language: z.string() }).optional(),
  rankings: z.array(z.object({ domain: z.string(), position: z.number() })),
});
const auditPayload = z.object({
  findings: z.array(z.object({ severity: z.string(), code: z.string() })),
  coverageStatus: z.string().optional(),
});
export type StrategyWidgetItem = {
  label: string;
  value: number | null;
  href?: string;
};
type WidgetUnit =
  | "count"
  | "clicks"
  | "conversions"
  | "rank"
  | "percent"
  | "usd"
  | "date"
  | "days";
type Widget = {
  id: string;
  status: StrategyQuality;
  value: number | null;
  unit: WidgetUnit;
  source: string;
  asOf: string | null;
  items: StrategyWidgetItem[];
  coverage?: { importedDays: number; expectedDays: number };
  emptyReason?:
    | "rank_comparison_missing"
    | "competitors_missing"
    | "competitor_comparison_missing"
    | "conversion_counts_missing";
};
function widget(
  id: string,
  value: number | null,
  source: string,
  options: {
    unit?: WidgetUnit;
    asOf?: string | null;
    items?: StrategyWidgetItem[];
    status?: StrategyQuality;
    coverage?: Widget["coverage"];
    emptyReason?: Widget["emptyReason"];
  } = {},
): Widget {
  return {
    id,
    value,
    source,
    status: options.status ?? (value === null ? "unavailable" : "ready"),
    unit: options.unit ?? "count",
    asOf: options.asOf ?? null,
    items: options.items ?? [],
    ...(options.coverage && { coverage: options.coverage }),
    ...(options.emptyReason && { emptyReason: options.emptyReason }),
  };
}

export async function savedStrategyWidgets(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  days: number,
  at: Date,
  proof?: KeywordVisibilityProof | null,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ);
  const { advanced, professional } = seoLicense(entitlement);
  const restrictedMetrics = [
    ...(advanced ? [] : advancedSeoMetrics),
    ...(professional ? [] : rankStrategyMetrics),
  ];
  const site = await seoSite(tx, scope, websiteId);
  const tenant = seoTenant(scope);
  const where = { ...tenant, websiteId };
  const website = "?website=" + websiteId;
  const href = (path: string) =>
    "/p/" + scope.projectId + "/seo/" + path + website;
  const from = new Date(+at - days * 86_400_000);
  const rankFrom = new Date(
    Math.max(+from, +at - researchEvidenceDays(entitlement, 400) * 86_400_000),
  );
  const current = await verifiedSeoProperty(tx, scope, websiteId, proof);
  const bindingId = site.properties.find(
    ({ provider }) => provider === DEFAULT_SEO_PROVIDER,
  )?.bindingId;
  const privileged = can(moduleScope(scope, "seo"), SEO_MANAGE);
  const [
    opps,
    ranks,
    competitors,
    briefs,
    goals,
    open,
    completed,
    audit,
    sync,
    successfulSyncAt,
    usage,
  ] = await Promise.all([
    professional
      ? tx.seoKeyword.findMany({
          where: { ...where, status: "active", opportunityWeight: { gt: 0 } },
          orderBy: [{ opportunityPoints: "desc" }, { id: "asc" }],
          take: 8,
          select: { keyword: true, opportunityScore: true, updatedAt: true },
        })
      : [],
    professional
      ? tx.seoRankObservation.findMany({
          where: { ...where, observedAt: { gte: rankFrom, lte: at } },
          orderBy: [{ observedAt: "desc" }, { id: "desc" }],
          take: 800,
          select: {
            trackingId: true,
            contextKey: true,
            keyword: true,
            position: true,
            previousPosition: true,
            observedAt: true,
            payload: true,
          },
        })
      : [],
    professional
      ? tx.seoCompetitor.findMany({
          where: { ...where, status: "active" },
          select: { domain: true, country: true, language: true },
          take: 100,
        })
      : [],
    professional
      ? tx.seoContentBrief.groupBy({
          by: ["planStatus"],
          where,
          _count: true,
          orderBy: { planStatus: "asc" },
        })
      : [],
    tx.seoStrategyGoal.count({
      where: {
        ...tenant,
        status: "active",
        metric: { notIn: restrictedMetrics },
        OR: [{ websiteId }, { websiteId: null }],
      },
    }),
    tx.seoStrategyMeasure.count({ where: { ...where, implementedAt: null } }),
    tx.seoStrategyMeasure.count({
      where: { ...where, implementedAt: { gte: from, lte: at } },
    }),
    current
      ? tx.seoIntelligenceRun.findFirst({
          where: {
            ...current.identity,
            kind: "audit",
            status: "succeeded",
            finishedAt: { lte: at },
          },
          orderBy: { finishedAt: "desc" },
          select: { result: true, finishedAt: true },
        })
      : null,
    bindingId
      ? tx.seoIntelligenceRun.findFirst({
          where: { ...where, bindingId, kind: "sync" },
          orderBy: { createdAt: "desc" },
          select: { status: true, finishedAt: true },
        })
      : null,
    current ? latestSuccessfulSeoSync(tx, current.identity) : null,
    privileged
      ? tx.seoKeywordResearch.aggregate({
          where: { ...where, createdAt: { gte: from, lte: at } },
          _sum: { actualCostMicros: true },
          _count: true,
        })
      : null,
  ]);

  const newest = new Map<string, (typeof ranks)[number]>();
  const earlier = new Map<string, (typeof ranks)[number]>();
  for (const rank of ranks) {
    const key = rank.trackingId + ":" + rank.contextKey;
    if (!newest.has(key)) newest.set(key, rank);
    else if (!earlier.has(key) && newest.get(key)!.observedAt > rank.observedAt)
      earlier.set(key, rank);
  }
  const changes = [...newest]
    .flatMap(([key, rank]) => {
      const parsed = tracksPayload.safeParse(rank.payload);
      const previous = earlier.get(key);
      if (
        !parsed.success ||
        !previous ||
        rank.position === null ||
        previous.position === null
      )
        return [];
      return [
        {
          label: rank.keyword,
          value: rank.position - previous.position,
          href: href("rank-tracking"),
        },
      ];
    })
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  const markets = new Set(
    competitors.map(({ domain, country, language }) =>
      [domain.replace(/^www\./, ""), country, language].join(":"),
    ),
  );
  const competitorChanges = new Map<string, number>();
  let comparedCompetitors = false;
  for (const [key, rank] of newest) {
    const currentRank = tracksPayload.safeParse(rank.payload);
    const before = tracksPayload.safeParse(earlier.get(key)?.payload);
    if (!currentRank.success || !before.success || !currentRank.data.context)
      continue;
    const { country, language } = currentRank.data.context;
    for (const { domain, position } of currentRank.data.rankings) {
      const normalized = domain.replace(/^www\./, "");
      if (!markets.has([normalized, country, language].join(":"))) continue;
      const previous = before.data.rankings.find(
        (item) => item.domain.replace(/^www\./, "") === normalized,
      );
      if (!previous) continue;
      comparedCompetitors = true;
      if (previous.position === position) continue;
      const change = position - previous.position;
      if (Math.abs(change) > Math.abs(competitorChanges.get(normalized) ?? 0))
        competitorChanges.set(normalized, change);
    }
  }

  const findings = auditPayload.safeParse(audit?.result);
  const issues = findings.success
    ? findings.data.findings.filter(({ severity }) =>
        ["critical", "high"].includes(severity),
      )
    : [];
  const issueCounts = new Map<string, number>();
  for (const issue of issues)
    issueCounts.set(issue.code, (issueCounts.get(issue.code) ?? 0) + 1);
  const syncTime = successfulSyncAt;
  const provisioning = !bindingId
    ? "unconfigured"
    : current
      ? (sync?.status ?? "not_imported")
      : "unavailable";
  const providerProblems = privileged
    ? await tx.seoRankTracking.count({
        where: {
          ...where,
          lastErrorCode: {
            in: [
              "SEO_KEYWORD_CONNECTION_REQUIRED",
              "SEO_KEYWORD_CONNECTION_CHANGED",
              "SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED",
              "SEO_COMPETITIVE_PROVIDER_UNAVAILABLE",
              "SEO_PROVIDER_INVALID_CREDENTIALS",
              "SEO_PROVIDER_PAYMENT_REQUIRED",
              "SEO_PROVIDER_UNAVAILABLE",
            ],
          },
        },
      })
    : 0;
  return {
    providerProblems,
    provisioning,
    rankLosses: changes.filter(({ value }) => value > 0),
    widgets: [
      widget("goals", goals, "Orbit SEO", {
        items: [{ label: "Goals", value: goals, href: href("goals") }],
      }),
      widget(
        "keyword-opportunities",
        opps[0]?.opportunityScore ?? null,
        "Orbit keyword opportunity score",
        {
          asOf: opps[0]?.updatedAt.toISOString(),
          items: opps.map((row) => ({
            label: row.keyword,
            value: row.opportunityScore,
            href: href("keyword-management"),
          })),
        },
      ),
      widget(
        "ranking-changes",
        changes.length
          ? changes.filter(({ value }) => value !== 0).length
          : null,
        "DataForSEO rank tracking",
        {
          status: changes.length
            ? ranks.length === 800
              ? "limited"
              : "ready"
            : "unavailable",
          asOf: ranks[0]?.observedAt.toISOString(),
          items: changes.filter(({ value }) => value !== 0).slice(0, 8),
          emptyReason:
            professional && !changes.length
              ? "rank_comparison_missing"
              : undefined,
        },
      ),
      widget(
        "competitor-trends",
        comparedCompetitors ? competitorChanges.size : null,
        "DataForSEO rank tracking",
        {
          asOf: ranks[0]?.observedAt.toISOString(),
          emptyReason:
            professional && !comparedCompetitors
              ? competitors.length
                ? "competitor_comparison_missing"
                : "competitors_missing"
              : undefined,
          items: [...competitorChanges.entries()]
            .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
            .slice(0, 8)
            .map(([label, value]) => ({
              label,
              value,
              href: href("competitors"),
            })),
        },
      ),
      widget(
        "content-pipeline",
        briefs.reduce((sum, item) => sum + item._count, 0),
        "Orbit SEO",
        {
          items: briefs.map(({ planStatus, _count }) => ({
            label: planStatus,
            value: _count,
            href: href("content"),
          })),
        },
      ),
      widget("open-measures", open, "Orbit SEO", {
        items: [{ label: "Open", value: open, href: href("measures") }],
      }),
      widget("completed-measures", completed, "Orbit SEO", {
        items: [
          { label: "Implemented", value: completed, href: href("measures") },
        ],
      }),
      widget(
        "technical-issues",
        findings.success ? issues.length : null,
        "Orbit SEO audit",
        {
          asOf: audit?.finishedAt?.toISOString(),
          status: findings.success
            ? findings.data.coverageStatus === "complete"
              ? "ready"
              : "limited"
            : "unavailable",
          items: [...issueCounts.entries()]
            .slice(0, 8)
            .map(([label, value]) => ({ label, value, href: href("audits") })),
        },
      ),
      widget(
        "data-freshness",
        current && syncTime
          ? Math.max(0, Math.floor((+at - Date.parse(syncTime)) / 86_400_000))
          : null,
        "Google Search Console",
        {
          unit: "days",
          asOf: current ? syncTime : null,
          status:
            current && syncTime
              ? provisioning === "succeeded"
                ? "ready"
                : "limited"
              : "unavailable",
          items: [
            {
              label: provisioning,
              value: null,
              href: href("search-performance"),
            },
          ],
        },
      ),
      widget(
        "provider-usage",
        usage?._sum.actualCostMicros == null
          ? null
          : usage._sum.actualCostMicros / 1e6,
        "DataForSEO settled usage",
        {
          unit: "usd",
          items: usage
            ? [
                {
                  label: "Requests",
                  value: usage._count,
                  href: href("keyword-management"),
                },
              ]
            : [],
        },
      ),
    ],
  };
}

export async function loadStrategyDashboard(
  scope: Scope,
  websiteId: string,
  days: number,
  {
    at = new Date(),
    searchTotals = "complete",
  }: {
    at?: Date;
    searchTotals?: "complete" | "observed";
  } = {},
) {
  const period = strategyPeriod(days, at);
  const previousPeriod = {
    startDate: shiftSeoDay(period.startDate, -days),
    endDate: shiftSeoDay(period.endDate, -days),
  };
  // Share the live property check for this request only. Each read still checks
  // the current actor, binding and credential before returning GSC evidence.
  const actor = await currentSeoActor(scope);
  const proof = await prepareSeoPropertyProof(actor, websiteId);
  const current = await currentSeoActor(scope);
  const [saved, outcome, previous] = await Promise.all([
    scopedRead(current.workspaceId, current.projectId, (tx) =>
      savedStrategyWidgets(tx, current, websiteId, days, at, proof),
    ),
    scopedRead(current.workspaceId, current.projectId, (tx) =>
      readSeoOutcomeAnalytics(
        tx,
        current,
        websiteId,
        period,
        proof,
        at,
        searchTotals,
      ),
    ),
    scopedRead(current.workspaceId, current.projectId, (tx) =>
      // Only the analytics conversion count is used from the previous period.
      readSeoOutcomeAnalytics(tx, current, websiteId, previousPeriod, null, at),
    ),
  ]);
  const { searchConsole, analytics, goals } = outcome;
  const organic = widget(
    "organic-performance",
    searchConsole.clicks,
    "Google Search Console",
    {
      unit: "clicks",
      status:
        searchConsole.clicks === null
          ? "unavailable"
          : ["complete", "no_traffic"].includes(searchConsole.state)
            ? "ready"
            : "limited",
      asOf: searchConsole.dataThrough,
      items:
        searchConsole.impressions === null
          ? []
          : [{ label: "Impressions", value: searchConsole.impressions }],
      coverage:
        searchConsole.state === "partial" &&
        searchConsole.clicks !== null &&
        searchConsole.coverage
          ? {
              importedDays: searchConsole.coverage.importedDays,
              expectedDays: searchConsole.coverage.expectedDays,
            }
          : undefined,
    },
  );
  const complete = ["complete", "no_traffic"].includes(analytics.state);
  const old = previous.analytics;
  const comparable =
    complete &&
    ["complete", "no_traffic"].includes(old.state) &&
    analytics.comparisonKey !== null &&
    analytics.comparisonKey === old.comparisonKey &&
    analytics.conversions !== null &&
    old.conversions !== null;
  const comparison = comparable
    ? [
        {
          label: previousPeriod.startDate + " – " + previousPeriod.endDate,
          value: old.conversions,
        },
        {
          label: period.startDate + " – " + period.endDate,
          value: analytics.conversions,
        },
        { label: "Δ", value: analytics.conversions! - old.conversions! },
      ]
    : [];
  const conversions = widget(
    "conversions",
    analytics.conversions,
    analytics.source ?? "Organic analytics",
    {
      unit: "conversions",
      status:
        analytics.conversions === null
          ? "unavailable"
          : complete
            ? "ready"
            : "limited",
      asOf: analytics.dataThrough,
      emptyReason:
        analytics.source &&
        analytics.conversions === null &&
        ["partial", "complete", "no_traffic"].includes(analytics.state)
          ? "conversion_counts_missing"
          : undefined,
      items: [
        ...comparison,
        ...goals.slice(0, 8).map((goal) => ({
          label: goal.mapping.label,
          value: goal.conversions,
        })),
      ],
    },
  );
  return {
    ...saved,
    analyticsError: ["auth_error", "permission_denied"].includes(
      analytics.state,
    ),
    widgets: [organic, conversions, ...saved.widgets],
  };
}
