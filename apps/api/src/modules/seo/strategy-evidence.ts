import { researchEvidenceDays } from "./seo-licensing.ts";
import { isAdvancedSeoMetric } from "./advanced-contract.ts";
import { readAdvancedStrategyMetric } from "./advanced-evidence.ts";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError, hash } from "../../shared.ts";
import { trackingTerms } from "./competitive-contract.ts";
import { keywordKey } from "./keyword-store.ts";
import { digestTerms, rankContext } from "./competitive-store.ts";
import { DATAFORSEO } from "./provider/index.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  DAY_MS,
  DEFAULT_SEO_PROVIDER,
  seoSite,
  seoTenant,
} from "./intelligence-store.ts";
import {
  prepareSeoPropertyProof,
  verifiedSeoProperty,
} from "./keyword-visibility.ts";
import { SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import type { SeoPeriod } from "./report-contract.ts";
import {
  loadSeoOutcomeAnalytics,
  readSeoOutcomeAccess,
} from "./strategy-analytics.ts";
import { seoConversionCategories } from "./strategy-analytics-contract.ts";
import type { AssessmentInput, StrategyMetric } from "./strategy-contract.ts";

export type StrategyQuality = "ready" | "limited" | "unavailable";
export type StrategyReading = {
  value: number | null;
  quality: StrategyQuality;
  source: string;
  comparisonKey: string | null;
  accessKey: string | null;
  sampleCount?: number;
  sourceCapturedAt?: string;
  asOf: string | null;
};
type MeasurementTarget = {
  websiteId?: string | null;
  keywordId?: string | null;
  clusterId?: string | null;
  marketKey?: string | null;
  landingUrl?: string | null;
  conversionMappingId?: string | null;
  geoPromptId?: string | null;
  metric: StrategyMetric;
};
export const searchCalendar = "America/Los_Angeles";
const isoDay = (value: number) => new Date(value).toISOString().slice(0, 10);
export const dayInCalendar = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone }).format(date);
export const lastCompleteDay = (timezone: string, now = new Date()) =>
  isoDay(Date.parse(dayInCalendar(now, timezone)) - DAY_MS);
export const completedSearchDay = (now = new Date()) =>
  lastCompleteDay(searchCalendar, now);
const width = (period: SeoPeriod) =>
  (Date.parse(period.endDate) - Date.parse(period.startDate)) / DAY_MS + 1;
export const strategyPeriod = (days: number, at = new Date()): SeoPeriod => {
  const endDate = completedSearchDay(at);
  return {
    startDate: isoDay(Date.parse(endDate) - (days - 1) * DAY_MS),
    endDate,
  };
};
export const isConversionMetric = (metric: string) =>
  metric === "conversion_rate" ||
  (seoConversionCategories as readonly string[]).includes(metric);

export const isSearchMetric = (metric: string) =>
  metric === "organic_clicks" || metric === "organic_impressions";

export async function metricCalendar(
  tx: DbTx,
  scope: Scope,
  websiteId: string | null,
  metric: string,
) {
  if (isSearchMetric(metric)) return searchCalendar;
  if (!isConversionMetric(metric)) return "UTC";
  return websiteId
    ? ((await readSeoOutcomeAccess(tx, scope, websiteId))?.timezone ?? null)
    : null;
}

export const unavailableReading = (source = "none"): StrategyReading => ({
  source,
  value: null,
  quality: "unavailable",
  comparisonKey: null,
  accessKey: null,
  asOf: null,
});
function reading(
  source: string,
  value: number | null,
  comparisonKey: string,
  asOf: string,
  ready: boolean,
  accessKey: string | null = null,
): StrategyReading {
  return {
    source,
    value,
    comparisonKey,
    accessKey,
    asOf,
    quality: value === null ? "unavailable" : ready ? "ready" : "limited",
  };
}
const searchRows = z.array(
  z.object({
    keys: z.tuple([z.string()]),
    clicks: z.number().nonnegative(),
    impressions: z.number().nonnegative(),
    position: z.number().nonnegative(),
  }),
);

async function searchReading(
  scope: Scope,
  websiteId: string,
  target: MeasurementTarget,
  period: SeoPeriod,
  propertyId?: string,
): Promise<StrategyReading> {
  const provider = "Google Search Console";
  if (target.marketKey) return unavailableReading(provider);
  const usesQueries =
    Boolean(target.keywordId || target.clusterId) && !target.landingUrl;
  const proof = await prepareSeoPropertyProof(scope, websiteId, usesQueries);
  if (!proof) return unavailableReading(provider);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const current = await verifiedSeoProperty(tx, scope, websiteId, proof);
    if (!current || (propertyId && current.binding.propertyId !== propertyId))
      return unavailableReading(provider);
    const metric =
      target.metric === "organic_clicks" ? "clicks" : "impressions";
    if (!target.landingUrl && !usesQueries) {
      const days = await tx.seoPerformanceDaily.findMany({
        where: {
          ...current.identity,
          day: { gte: period.startDate, lte: period.endDate },
        },
      });
      if (!days.length) return unavailableReading(provider);
      return reading(
        provider,
        days.reduce((sum, day) => sum + day[metric], 0),
        hash([current.identity.bindingId, "daily", metric]),
        new Date(Math.max(...days.map((day) => +day.fetchedAt))).toISOString(),
        days.length === width(period),
        current.identity.bindingId,
      );
    }
    const queryRetention = current.settings.keywordRetentionDays;
    if (usesQueries && !queryRetention) return unavailableReading(provider);
    const kind = usesQueries ? "query" : "page";
    const snapshot = await tx.seoSnapshot.findFirst({
      where: {
        ...current.identity,
        kind,
        key: period.startDate + ":" + period.endDate,
        ...(usesQueries
          ? {
              fetchedAt: {
                gte: new Date(Date.now() - queryRetention! * DAY_MS),
              },
            }
          : {}),
      },
    });
    const parsed = searchRows.safeParse(snapshot?.value);
    if (!snapshot || !parsed.success) return unavailableReading(provider);
    const terms = usesQueries
      ? await strategyKeywords(tx, scope, websiteId, target)
      : [];
    const keySet = new Set(terms.map((keyword) => keyword.normalized));
    const matches = parsed.data.filter(({ keys: [key] }) =>
      target.landingUrl
        ? seoPageUrl(key) === target.landingUrl
        : keySet.has(keywordKey(key)),
    );
    if (!matches.length) return unavailableReading(provider);
    // Exact saved ranges are comparable for returned rows. The capped snapshot must cover every requested key.
    const distinct = new Set(
      matches.map(({ keys: [key] }) => (usesQueries ? keywordKey(key) : key)),
    );
    return reading(
      provider,
      matches.reduce((sum, row) => sum + row[metric], 0),
      hash([
        current.identity.bindingId,
        kind,
        metric,
        [...keySet].sort(),
        target.landingUrl,
      ]),
      snapshot.fetchedAt.toISOString(),
      distinct.size === (target.landingUrl ? 1 : keySet.size),
      current.identity.bindingId,
    );
  });
}

function strategyKeywords(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  target: MeasurementTarget,
) {
  const [country, language] = target.marketKey?.split(":") ?? [];
  return tx.seoKeyword.findMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      status: { not: "archived" },
      ...(target.keywordId ? { id: target.keywordId } : {}),
      ...(target.clusterId ? { clusterId: target.clusterId } : {}),
      ...(country && language
        ? { country: country.toUpperCase(), language }
        : {}),
    },
    select: { id: true, keyword: true, normalized: true, landingPages: true },
    orderBy: { id: "asc" },
    take: 501,
  });
}

async function rankReading(
  scope: Scope,
  websiteId: string,
  target: MeasurementTarget,
  period: SeoPeriod,
): Promise<StrategyReading> {
  const provider = "DataForSEO rank tracking";
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const entitlement = await requireSeoAccess(tx, scope, SEO_READ, "professional");
    const site = await seoSite(tx, scope, websiteId);
    const keywords = await strategyKeywords(tx, scope, websiteId, target);
    if (keywords.length > 500) return unavailableReading(provider);
    const ids = keywords
      .filter(
        (keyword) =>
          !target.landingUrl ||
          (Array.isArray(keyword.landingPages) &&
            keyword.landingPages.some((page) => page !== null && typeof page === "object" && !Array.isArray(page) && typeof page.url === "string" && seoPageUrl(page.url) === target.landingUrl)),
      )
      .map(({ id }) => id);
    if (!ids.length) return unavailableReading(provider);
    const tracks = await tx.seoRankTracking.findMany({
      where: { ...seoTenant(scope), websiteId, keywordId: { in: ids } },
      select: { id: true, keywordId: true, terms: true, contextKey: true },
      take: 501,
    });
    const market = target.marketKey;
    const selected = tracks.filter((track) => {
      const terms = trackingTerms.safeParse(track.terms);
      return (
        terms.success &&
        (!market ||
          [terms.data.country.toLowerCase(), terms.data.language].join(":") ===
            market)
      );
    });
    if (
      !selected.length ||
      tracks.length > 500 ||
      new Set(selected.map((track) => track.contextKey)).size !== 1
    )
      return unavailableReading(provider);
    const byId = new Map(
      keywords.map((keyword) => [keyword.id, keyword.keyword]),
    );
    const host = new URL(site.url).hostname;
    const termsByTrack = selected.map((track) => ({
      trackingId: track.id,
      contextKey: digestTerms([
        DATAFORSEO,
        byId.get(track.keywordId),
        host,
        rankContext(trackingTerms.parse(track.terms)),
      ]),
    }));
    const from = new Date(Math.max(Date.parse(period.startDate), Date.now() - researchEvidenceDays(entitlement, 400) * DAY_MS));
    const until = new Date(Date.parse(period.endDate) + DAY_MS);
    const rows = await tx.seoRankObservation.findMany({
      where: {
        ...seoTenant(scope),
        websiteId,
        OR: termsByTrack,
        observedAt: { gte: from, lt: until },
      },
      distinct: ["trackingId"],
      orderBy: [{ observedAt: "desc" }, { id: "desc" }],
      take: 500,
    });
    if (!rows.length) return unavailableReading(provider);
    const usable = rows.filter(({ position, payload, url }) =>
      position !== null
        ? !target.landingUrl ||
          (url !== null && seoPageUrl(url) === target.landingUrl)
        : z.object({ verifiedDepth: z.number().min(10) }).safeParse(payload)
            .success,
    );
    if (!usable.length) return unavailableReading(provider);
    const ranked = usable.flatMap(({ position }) =>
      position === null ? [] : [position],
    );
    const inTopTen = ranked.filter((position) => position <= 10).length;
    const value =
      target.metric === "top10"
        ? inTopTen
        : target.metric === "visibility"
          ? (100 * ranked.length) / usable.length
          : ranked.length
            ? ranked.reduce((sum, position) => sum + position, 0) /
              ranked.length
            : null;
    return reading(
      provider,
      value,
      hash([
        target.metric,
        selected[0]!.contextKey,
        termsByTrack.map(({ contextKey }) => contextKey).sort(),
      ]),
      rows[0]!.observedAt.toISOString(),
      usable.length === selected.length &&
        (target.metric !== "rank" || ranked.length === usable.length),
    );
  });
}

async function measureWebsite(
  scope: Scope,
  websiteId: string,
  target: MeasurementTarget,
  period: SeoPeriod,
) {
  if (isConversionMetric(target.metric)) {
    if (
      target.marketKey ||
      target.keywordId ||
      target.clusterId ||
      target.landingUrl ||
      width(period) > 90
    )
      return unavailableReading("Organic analytics");
    const result = await loadSeoOutcomeAnalytics(scope, websiteId, {
      ...period,
      page: target.landingUrl ?? undefined,
    });
    const goal = result.goals.find(
      ({ mapping }) => mapping.id === target.conversionMappingId,
    );
    if (
      goal &&
      (target.metric === "conversion_rate" ||
        target.metric === goal.mapping.category)
    ) {
      return reading(
        result.analytics.source ?? "Organic analytics",
        target.metric === "conversion_rate"
          ? goal.rate === null
            ? null
            : goal.rate * 100
          : goal.conversions,
        goal.comparisonKey,
        result.analytics.dataThrough ?? period.endDate,
        goal.state === "complete" || goal.state === "no_traffic",
        result.analytics.comparisonKey,
      );
    }
    if (
      !target.conversionMappingId &&
      target.metric === "conversion_rate" &&
      result.analytics.comparisonKey
    ) {
      return reading(
        result.analytics.source ?? "Organic analytics",
        result.analytics.conversionRate === null
          ? null
          : result.analytics.conversionRate * 100,
        result.analytics.comparisonKey,
        result.analytics.dataThrough ?? period.endDate,
        result.analytics.state === "complete" ||
          result.analytics.state === "no_traffic",
        result.analytics.comparisonKey,
      );
    }
    return unavailableReading("Organic analytics");
  }
  if (
    target.metric === "organic_clicks" ||
    target.metric === "organic_impressions"
  )
    return searchReading(scope, websiteId, target, period);
  return rankReading(scope, websiteId, target, period);
}

type SearchProperty =
  | { kind: "domain"; key: string; hostname: string }
  | { kind: "prefix"; key: string; hostname: string };
function searchProperty(externalId: string): SearchProperty | null {
  if (externalId.startsWith("sc-domain:")) {
    const hostname = externalId
      .slice("sc-domain:".length)
      .toLowerCase()
      .replace(/\.$/, "");
    return hostname
      ? { kind: "domain", key: "sc-domain:" + hostname, hostname }
      : null;
  }
  const url = URL.parse(externalId);
  return url && ["http:", "https:"].includes(url.protocol)
    ? { kind: "prefix", key: url.href, hostname: url.hostname }
    : null;
}
function propertiesOverlap(a: SearchProperty, b: SearchProperty) {
  if (a.kind === "prefix" && b.kind === "prefix")
    return a.key.startsWith(b.key) || b.key.startsWith(a.key);
  const domainIncludes = (domain: SearchProperty, other: SearchProperty) =>
    domain.kind === "domain" &&
    (other.hostname === domain.hostname ||
      other.hostname.endsWith("." + domain.hostname));
  return domainIncludes(a, b) || domainIncludes(b, a);
}

async function projectSearchReadings(
  scope: Scope,
  target: MeasurementTarget,
  period: SeoPeriod,
  sites: Array<{ id: string; properties: Array<{ propertyId: string }> }>,
) {
  const groups = new Map<
    string,
    {
      property: SearchProperty;
      sites: Array<{ id: string; propertyId: string }>;
    }
  >();
  let incomplete = false;
  for (const site of sites) {
    const propertyId = site.properties[0]?.propertyId;
    const property = propertyId ? searchProperty(propertyId) : null;
    if (!property || !propertyId) {
      incomplete = true;
      continue;
    }
    const group = groups.get(property.key);
    if (group) group.sites.push({ id: site.id, propertyId });
    else
      groups.set(property.key, {
        property,
        sites: [{ id: site.id, propertyId }],
      });
  }
  const sources = [...groups.values()];
  if (
    sources.some(({ property }, i) =>
      sources
        .slice(i + 1)
        .some((other) => propertiesOverlap(property, other.property)),
    )
  ) {
    return [
      {
        ...unavailableReading("Google Search Console"),
        quality: "limited" as const,
      },
    ];
  }
  const readings = incomplete
    ? [unavailableReading("Google Search Console")]
    : [];
  for (const group of sources) {
    let best = unavailableReading("Google Search Console");
    for (const site of group.sites) {
      const reading = await searchReading(
        scope,
        site.id,
        target,
        period,
        site.propertyId,
      );
      if (reading.quality === "ready") {
        best = reading;
        break;
      }
      if (reading.value !== null) best = reading;
    }
    readings.push(best);
  }
  return readings;
}

export async function readStrategyMetric(
  scope: Scope,
  target: MeasurementTarget,
  period: SeoPeriod,
) {
  if (period.startDate > period.endDate) return unavailableReading();
  if (isAdvancedSeoMetric(target.metric)) return target.websiteId
    ? (await readAdvancedStrategyMetric(scope, target.websiteId, target.metric, period, target.geoPromptId)) ?? unavailableReading("DataForSEO")
    : unavailableReading("DataForSEO");
  if (target.websiteId)
    return measureWebsite(scope, target.websiteId, target, period);
  const sites = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, scope, SEO_READ);
    return tx.seoWebsite.findMany({
      where: { ...seoTenant(scope), archivedAt: null },
      select: {
        id: true,
        properties: {
          where: { provider: DEFAULT_SEO_PROVIDER },
          select: { propertyId: true },
        },
      },
      orderBy: { id: "asc" },
      take: 21,
    });
  });
  if (!sites.length || sites.length > 20) return unavailableReading();
  if (
    target.metric === "rank" ||
    target.metric === "visibility" ||
    isConversionMetric(target.metric)
  ) {
    return sites.length === 1
      ? measureWebsite(scope, sites[0]!.id, target, period)
      : unavailableReading();
  }
  const sources = isSearchMetric(target.metric)
    ? await projectSearchReadings(scope, target, period, sites)
    : await Promise.all(
        sites.map((site) => measureWebsite(scope, site.id, target, period)),
      );
  const measured = sources.filter(({ value }) => value !== null);
  if (!measured.length)
    return (
      sources.find(({ quality }) => quality === "limited") ??
      unavailableReading()
    );
  const sourcesMatch = new Set(measured.map(({ source }) => source)).size === 1;
  return reading(
    measured[0]!.source,
    measured.reduce((sum, item) => sum + item.value!, 0),
    hash(sources.map(({ comparisonKey }) => comparisonKey)),
    measured.map(({ asOf }) => asOf ?? "").sort()[0]!,
    sourcesMatch && sources.every(({ quality }) => quality === "ready"),
  );
}

export function assessmentPeriods(
  input: AssessmentInput,
  implementedAt: Date,
  timezone: string,
) {
  const before = { startDate: input.beforeStart, endDate: input.beforeEnd };
  const after = { startDate: input.afterStart, endDate: input.afterEnd };
  const implementation = dayInCalendar(implementedAt, timezone);
  if (
    width(before) < 1 ||
    width(before) > 90 ||
    width(before) !== width(after) ||
    before.endDate >= implementation ||
    after.startDate <= implementation ||
    after.endDate > lastCompleteDay(timezone)
  )
    throw new DomainError("SEO_MEASURE_PERIODS_NOT_COMPARABLE", 422);
  return { before, after };
}

export function compareStrategyReadings(
  before: StrategyReading,
  after: StrategyReading,
) {
  const comparable =
    before.comparisonKey !== null &&
    before.comparisonKey === after.comparisonKey &&
    before.source === after.source &&
    before.accessKey === after.accessKey &&
    before.quality === "ready" &&
    after.quality === "ready" &&
    before.value !== null &&
    after.value !== null;
  return {
    before,
    after,
    comparable,
    delta: comparable ? after.value! - before.value! : null,
    interpretation: "observed_change" as const,
  };
}
