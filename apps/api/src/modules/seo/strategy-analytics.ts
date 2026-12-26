import { readModuleWebsiteAnalytics } from "../../platform/analytics/consumer.ts";
import type { WebsiteAnalyticsRequest } from "../../platform/analytics/providers.ts";
import { z } from "zod";
import {
  scoped,
  scopedRead,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type AnalyticsPeriod,
  type OrganicAnalyticsBinding,
  type OrganicAnalyticsCatalog,
  type OrganicAnalyticsFacts,
  organicAnalyticsSource,
} from "../../platform/analytics/summary.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSettings } from "./intelligence-contract.ts";
import {
  currentSeoActor,
  DAY_MS,
  DEFAULT_SEO_PROVIDER,
  seoSite,
  seoTenant,
  shiftSeoDay,
} from "./intelligence-store.ts";
import {
  type KeywordVisibilityProof,
  prepareSeoPropertyProof,
  verifiedSeoProperty,
} from "./keyword-visibility.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import {
  type SeoOutcomeAnalytics,
  type SeoOutcomeGoalCatalog,
  type SeoOutcomeGoalInput,
  type SeoOutcomeGoalMapping,
  type SeoOutcomeQuery,
  type SeoOutcomeState,
  seoOutcomeQuery,
} from "./strategy-analytics-contract.ts";

const gscTimezone = "America/Los_Angeles";
const resultPageLimit = 12;
const mappingLimit = 50;
const snapshotPageRows = z
  .array(
    z.object({
      keys: z.tuple([z.string().max(2048)]),
      clicks: z.number().nonnegative(),
      impressions: z.number().nonnegative(),
    }),
  )
  .max(100);

export function outcomeDates(period: AnalyticsPeriod) {
  const count =
    (Date.parse(period.endDate) - Date.parse(period.startDate)) / DAY_MS + 1;
  return Array.from({ length: count }, (_, days) =>
    shiftSeoDay(period.startDate, days),
  );
}

export function outcomePeriod(
  input: SeoOutcomeQuery,
  timezone: string,
  now: Date,
) {
  if (input.startDate && input.endDate)
    return { startDate: input.startDate, endDate: input.endDate };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (kind: string) =>
    parts.find((value) => value.type === kind)!.value;
  const today = [part("year"), part("month"), part("day")].join("-");
  return {
    startDate: shiftSeoDay(today, -28),
    endDate: shiftSeoDay(today, -1),
  };
}

function coverage(period: AnalyticsPeriod, observed: Set<string>) {
  const dates = outcomeDates(period);
  const missingDays = dates.filter((date) => !observed.has(date));
  return {
    expectedDays: dates.length,
    importedDays: dates.length - missingDays.length,
    missingDays,
  };
}

function ownUrl(value: string, siteUrl: string) {
  const url = seoPageUrl(value, siteUrl);
  if (!url) throw new DomainError("SEO_OUTCOME_WEBSITE_PAGE_REQUIRED", 400);
  return url;
}

function sourceBinding(settings: ReturnType<typeof seoSettings.parse>) {
  if (settings.analytics)
    return {
      provider: settings.analytics.provider,
      binding: settings.analytics satisfies OrganicAnalyticsBinding,
    };
  if (!settings.matomo) return null;
  return {
    provider: "matomo",
    binding: {
      connectionId: settings.matomo.connectionId,
      siteId: String(settings.matomo.siteId),
    } satisfies OrganicAnalyticsBinding,
  };
}

type OutcomeSource = NonNullable<ReturnType<typeof sourceBinding>>;
type OutcomeSite = Awaited<ReturnType<typeof seoSite>>;
type OutcomeGoalRow = Omit<SeoOutcomeGoalMapping, "updatedAt" | "category"> & {
  updatedAt: Date;
  category: string;
};

function displayMapping(row: OutcomeGoalRow): SeoOutcomeGoalMapping {
  return {
    id: row.id,
    externalGoalId: row.externalGoalId,
    category: row.category as SeoOutcomeGoalMapping["category"],
    label: row.label,
    entryUrl: row.entryUrl,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function goalScope(scope: Scope, websiteId: string, target: OutcomeSource) {
  return {
    ...seoTenant(scope),
    websiteId,
    provider: target.provider,
    connectionId:
      "connectionId" in target.binding ? target.binding.connectionId : null,
    siteId: target.binding.siteId,
  };
}

async function currentMappings(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  target: OutcomeSource,
  goalIds?: string[],
) {
  return tx.seoConversionGoalMapping.findMany({
    where: {
      ...goalScope(scope, websiteId, target),
      archivedAt: null,
      ...(goalIds ? { externalGoalId: { in: goalIds } } : {}),
    },
    orderBy: [{ category: "asc" }, { label: "asc" }, { id: "asc" }],
    take: mappingLimit,
  });
}

function siteBinding(site: OutcomeSite) {
  return sourceBinding(seoSettings.parse(site.intelligence?.settings ?? {}));
}

async function describeAnalytics(tx: DbTx, scope: Scope, site: OutcomeSite) {
  const target = siteBinding(site);
  const source = target ? organicAnalyticsSource(target.provider) : undefined;
  const catalog =
    target && source ? await source.describe(tx, scope, target.binding) : null;
  return { target, source, catalog };
}

/** Current source authority for reading previously derived analytics evidence. */
export async function readSeoOutcomeAccess(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
): Promise<{ accessKey: string; timezone: string } | null> {
  await requireSeoAccess(tx, scope, SEO_READ);
  const site = await seoSite(tx, scope, websiteId);
  const { catalog } = await describeAnalytics(tx, scope, site);
  if (
    !catalog?.version ||
    catalog.state !== "complete" ||
    !catalog.comparisonKey ||
    !catalog.timezone
  )
    return null;
  return {
    accessKey: hash([catalog.comparisonKey, catalog.timezone]),
    timezone: catalog.timezone,
  };
}

export async function readSeoOutcomeGoalCatalog(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
): Promise<SeoOutcomeGoalCatalog> {
  await requireSeoAccess(tx, scope, SEO_READ);
  const site = await seoSite(tx, scope, websiteId);
  const { target, catalog } = await describeAnalytics(tx, scope, site);
  if (!target || !catalog?.version) {
    return {
      source: target?.provider ?? null,
      state: catalog?.state ?? "unconfigured",
      mappings: [],
      options: [],
      warnings: catalog?.warnings ?? [
        "SEO_ORGANIC_ANALYTICS_BINDING_UNAVAILABLE",
      ],
    };
  }
  const mappings = await currentMappings(tx, scope, websiteId, target);
  return {
    source: target.provider,
    state: catalog.state,
    mappings: mappings.map(displayMapping),
    options: catalog.goals,
    warnings: catalog.warnings,
  };
}

export async function prepareSeoOutcomeGoal(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: SeoOutcomeGoalInput,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const site = await seoSite(tx, scope, websiteId);
  const entryUrl = input.entryUrl ? ownUrl(input.entryUrl, site.url) : null;
  const { target, catalog } = await describeAnalytics(tx, scope, site);
  if (!target || !catalog?.version)
    throw new DomainError("SEO_ORGANIC_ANALYTICS_BINDING_UNAVAILABLE", 403);
  if (
    !catalog.goals.some(
      ({ externalGoalId }) => externalGoalId === input.externalGoalId,
    )
  )
    throw new DomainError("SEO_CONVERSION_GOAL_NOT_CONFIGURED", 409);
  return {
    target,
    entryUrl,
    policyFingerprint: hash([target, catalog.version]),
  };
}

export async function saveSeoOutcomeGoal(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: SeoOutcomeGoalInput,
  expectedFingerprint?: string,
) {
  const before = await prepareSeoOutcomeGoal(tx, scope, websiteId, input);
  if (expectedFingerprint && before.policyFingerprint !== expectedFingerprint)
    throw new DomainError("SEO_CONVERSION_SOURCE_CHANGED", 409);

  const key = {
    ...goalScope(scope, websiteId, before.target),
    externalGoalId: input.externalGoalId,
  };
  const fields = {
    label: input.label,
    category: input.category,
    entryUrl: before.entryUrl,
    updatedBy: scope.userId,
    archivedAt: null,
  };
  // Nullable native connection identity needs a null-safe unique index and serialized upsert.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(key)},0))`;
  const existing = await tx.seoConversionGoalMapping.findFirst({
    where: key,
    select: { id: true },
  });
  const saved = existing
    ? await tx.seoConversionGoalMapping.update({
        where: { id: existing.id },
        data: fields,
      })
    : await tx.seoConversionGoalMapping.create({
        data: { ...key, ...fields, createdBy: scope.userId },
      });

  const after = await prepareSeoOutcomeGoal(tx, scope, websiteId, input);
  if (before.policyFingerprint !== after.policyFingerprint)
    throw new DomainError("SEO_CONVERSION_SOURCE_CHANGED", 409);
  await audit(tx, scope, "seo.conversion_goal_mapping_saved", saved.id, {
    websiteId,
    category: input.category,
  });
  return displayMapping(saved);
}

export async function prepareArchiveSeoOutcomeGoal(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  mappingId: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  await seoSite(tx, scope, websiteId);
  const mapping = await tx.seoConversionGoalMapping.findFirst({
    where: { ...seoTenant(scope), websiteId, id: mappingId, archivedAt: null },
    select: { id: true, updatedAt: true },
  });
  if (!mapping) throw new DomainError("SEO_CONVERSION_MAPPING_NOT_FOUND", 404);
  return {
    fingerprint: hash([mapping.id, mapping.updatedAt.toISOString()]),
    updatedAt: mapping.updatedAt,
  };
}

export async function archiveSeoOutcomeGoal(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  mappingId: string,
  expectedFingerprint?: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  await seoSite(tx, scope, websiteId);
  const revision = expectedFingerprint
    ? await prepareArchiveSeoOutcomeGoal(tx, scope, websiteId, mappingId)
    : null;
  if (revision && revision.fingerprint !== expectedFingerprint)
    throw new DomainError("SEO_CONVERSION_MAPPING_CHANGED", 409);
  const result = await tx.seoConversionGoalMapping.updateMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      id: mappingId,
      archivedAt: null,
      ...(revision ? { updatedAt: revision.updatedAt } : {}),
    },
    data: { archivedAt: new Date(), updatedBy: scope.userId },
  });
  if (!result.count && revision)
    throw new DomainError("SEO_CONVERSION_MAPPING_CHANGED", 409);
  if (result.count)
    await audit(tx, scope, "seo.conversion_goal_mapping_archived", mappingId, {
      websiteId,
    });
  return { id: mappingId, archived: true };
}

type GscFact = SeoOutcomeAnalytics["searchConsole"];
type GscPage = { url: string; clicks: number; impressions: number };

async function searchConsoleFacts(
  tx: DbTx,
  scope: Scope,
  site: OutcomeSite,
  period: AnalyticsPeriod,
  proof: KeywordVisibilityProof | null,
  searchTotals: "complete" | "observed",
) {
  const target = await verifiedSeoProperty(tx, scope, site.id, proof);
  const base: GscFact = {
    state: site.properties.some(
      ({ provider }) => provider === DEFAULT_SEO_PROVIDER,
    )
      ? "permission_denied"
      : "unconfigured",
    period,
    timezone: gscTimezone,
    aggregation: "property_daily",
    clicks: null,
    impressions: null,
    coverage: null,
    dataThrough: null,
    pageCoverage: "unavailable",
    pageFetchedAt: null,
    comparisonKey: null,
    warnings: [],
  };
  if (!target)
    return {
      facts: {
        ...base,
        warnings: [
          base.state === "unconfigured"
            ? "SEO_PROPERTY_NOT_LINKED"
            : "SEO_CURRENT_PROPERTY_ACCESS_UNCONFIRMED",
        ],
      },
      pages: [] as GscPage[],
    };
  const [daily, page] = await Promise.all([
    tx.seoPerformanceDaily.findMany({
      where: {
        ...target.identity,
        day: { gte: period.startDate, lte: period.endDate },
      },
      orderBy: { day: "asc" },
      select: { day: true, clicks: true, impressions: true },
    }),
    tx.seoSnapshot.findFirst({
      where: {
        ...target.identity,
        kind: "page",
        key: `${period.startDate}:${period.endDate}`,
        fetchedAt: {
          gte: new Date(Date.now() - target.settings.retentionDays * DAY_MS),
        },
      },
      select: { value: true, fetchedAt: true },
    }),
  ]);

  const dates = coverage(period, new Set(daily.map(({ day }) => day)));
  const complete = !dates.missingDays.length;
  const hasTotals =
    complete || (searchTotals === "observed" && daily.length > 0);
  const clicks = hasTotals
    ? daily.reduce((total, row) => total + row.clicks, 0)
    : null;
  const impressions = hasTotals
    ? daily.reduce((total, row) => total + row.impressions, 0)
    : null;
  const parsed = snapshotPageRows.safeParse(page?.value);
  const pages = new Map<string, GscPage>();
  if (parsed.success)
    for (const row of parsed.data) {
      const url = seoPageUrl(row.keys[0], site.url);
      if (url && !pages.has(url))
        pages.set(url, {
          url,
          clicks: row.clicks,
          impressions: row.impressions,
        });
    }

  const facts: GscFact = {
    ...base,
    clicks,
    impressions,
    state: complete
      ? impressions === 0
        ? "no_traffic"
        : "complete"
      : daily.length
        ? "partial"
        : "not_imported",
    coverage: dates,
    dataThrough: complete
      ? (daily.at(-1)?.day ?? null)
      : dates.missingDays[0] === period.startDate
        ? null
        : shiftSeoDay(dates.missingDays[0]!, -1),
    pageCoverage: parsed.success ? "returned_rows" : "not_imported",
    pageFetchedAt: parsed.success ? page!.fetchedAt.toISOString() : null,
    comparisonKey: hash([
      target.identity.bindingId,
      target.identity.provider,
      gscTimezone,
      "web",
    ]),
    warnings: [
      "SEO_GSC_FINAL_DATA_CAN_BE_DELAYED",
      ...(parsed.success
        ? ["SEO_GSC_PAGE_SNAPSHOT_RETURNS_TOP_ROWS"]
        : ["SEO_GSC_MATCHING_PAGE_SNAPSHOT_NOT_IMPORTED"]),
    ],
  };
  return { facts, pages: [...pages.values()] };
}

function mergeLandingPages(
  websiteUrl: string,
  gsc: GscPage[],
  landing: OrganicAnalyticsFacts["landingPages"],
  page?: string,
) {
  const rows = new Map<string, SeoOutcomeAnalytics["landingPages"][number]>();
  const row = (url: string) => {
    const current = rows.get(url) ?? {
      url,
      googleClicks: null,
      googleImpressions: null,
      organicEntryVisits: null,
    };
    rows.set(url, current);
    return current;
  };
  for (const item of gsc)
    if (!page || page === item.url)
      Object.assign(row(item.url), {
        googleClicks: item.clicks,
        googleImpressions: item.impressions,
      });
  for (const item of landing) {
    const url = seoPageUrl(item.url, websiteUrl);
    if (url && (!page || page === url))
      row(url).organicEntryVisits = item.visits;
  }
  if (page) return [row(page)];
  const all = [...rows.values()];
  const rankedByGoogle = all
    .filter(({ googleClicks }) => googleClicks !== null)
    .sort(
      (a, b) =>
        (b.googleClicks ?? 0) - (a.googleClicks ?? 0) ||
        a.url.localeCompare(b.url),
    );
  const rankedByVisits = all
    .filter(({ organicEntryVisits }) => organicEntryVisits !== null)
    .sort(
      (a, b) =>
        (b.organicEntryVisits ?? 0) - (a.organicEntryVisits ?? 0) ||
        a.url.localeCompare(b.url),
    );
  const reserved = resultPageLimit / 2;
  const ordered = [
    ...rankedByGoogle.slice(0, reserved),
    ...rankedByVisits.slice(0, reserved),
    ...rankedByGoogle,
    ...rankedByVisits,
    ...all,
  ];
  return [...new Map(ordered.map((item) => [item.url, item])).values()].slice(
    0,
    resultPageLimit,
  );
}

async function checkedOrganicSource(
  tx: DbTx,
  scope: Scope,
  site: OutcomeSite,
  input: SeoOutcomeQuery,
  page: string | undefined,
  now: Date,
) {
  const { target, catalog, source } = await describeAnalytics(tx, scope, site);
  let period = outcomePeriod(input, catalog?.timezone ?? gscTimezone, now);
  if (!target || !source || !catalog?.version)
    return {
      target,
      catalog,
      facts: null,
      mappings: [],
      period,
      changed: false,
    };
  const version = catalog.version;
  const mappings = await currentMappings(
    tx,
    scope,
    site.id,
    target,
    catalog.goals.map(({ externalGoalId }) => externalGoalId),
  );
  const read = (period: AnalyticsPeriod) =>
    source.read(tx, scope, target.binding, {
      period,
      ...(page ? { page } : {}),
      goalIds: mappings.map(({ externalGoalId }) => externalGoalId),
      version,
    });
  let facts = await read(period);
  if (!catalog.timezone && facts?.timezone && !input.startDate) {
    const localPeriod = outcomePeriod(input, facts.timezone, now);
    if (localPeriod.endDate !== period.endDate) {
      period = localPeriod;
      facts = await read(period);
    }
  }

  const latest = siteBinding(await seoSite(tx, scope, site.id));
  const changed = !facts || hash(latest) !== hash(target);
  return changed
    ? { target, catalog: null, facts: null, mappings: [], period, changed }
    : { target, catalog, facts, mappings, period, changed };
}

export function organicGoalResults(
  facts: OrganicAnalyticsFacts | null,
  catalog: OrganicAnalyticsCatalog | null,
  mappings: OutcomeGoalRow[],
): SeoOutcomeAnalytics["goals"] {
  if (!facts || !catalog?.comparisonKey || !facts.timezone) return [];
  return mappings.flatMap((mapping) => {
    const goal = facts.goals.find(
      ({ externalGoalId }) => externalGoalId === mapping.externalGoalId,
    );
    if (!goal) return [];
    const state: SeoOutcomeState = !goal.coverage.importedDays
      ? "not_imported"
      : goal.coverage.missingDays.length
        ? "partial"
        : facts.state === "partial"
          ? "partial"
          : facts.state === "stale"
            ? "stale"
            : goal.visits === 0
              ? "no_traffic"
              : "complete";
    return [
      {
        mapping: displayMapping(mapping),
        visits: goal.visits,
        convertedVisits: goal.convertedVisits,
        conversions: goal.conversions,
        rate: goal.rate,
        state,
        attribution: catalog.attribution,
        coverage: goal.coverage,
        comparisonKey: hash([
          catalog.comparisonKey,
          facts.timezone,
          mapping.id,
          mapping.category,
          mapping.entryUrl,
        ]),
      },
    ];
  });
}

export async function readSeoOutcomeAnalytics(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  raw: SeoOutcomeQuery,
  proof: KeywordVisibilityProof | null,
  now = new Date(),
  searchTotals: "complete" | "observed" = "complete",
): Promise<SeoOutcomeAnalytics> {
  const input = seoOutcomeQuery.parse(raw);
  await requireSeoAccess(tx, scope, SEO_READ);
  const site = await seoSite(tx, scope, websiteId);
  const page = input.page ? ownUrl(input.page, site.url) : undefined;
  const google = await searchConsoleFacts(
    tx,
    scope,
    site,
    outcomePeriod(input, gscTimezone, now),
    proof,
    searchTotals,
  );
  const { target, catalog, facts, mappings, period, changed } =
    await checkedOrganicSource(tx, scope, site, input, page, now);
  // A property relink during a multi-source read must not release older facts.
  const finalGoogle =
    google.facts.comparisonKey &&
    !(await verifiedSeoProperty(tx, scope, websiteId, proof))
      ? await searchConsoleFacts(
          tx,
          scope,
          site,
          google.facts.period,
          null,
          searchTotals,
        )
      : google;
  return {
    websiteId,
    searchConsole: finalGoogle.facts,
    analytics: {
      metricDefinition:
        facts?.metricDefinition ??
        (target?.provider === "matomo"
          ? "matomo-import-v1"
          : target?.provider === "native"
            ? "orbit-native-v1"
            : null),
      source: target?.provider ?? null,
      state: changed
        ? "permission_denied"
        : (facts?.state ?? catalog?.state ?? "unconfigured"),
      period,
      timezone: facts?.timezone ?? catalog?.timezone ?? null,
      aggregation: "site_daily",
      attribution: catalog?.attribution ?? null,
      visits: facts?.visits ?? null,
      pageViews: facts?.pageViews ?? null,
      conversions: facts?.conversions ?? null,
      conversionRate: facts?.conversionRate ?? null,
      coverage: facts?.coverage ?? null,
      pageCoverage: facts?.pageCoverage ?? null,
      dataThrough: facts?.dataThrough ?? null,
      comparisonKey:
        catalog?.comparisonKey && facts?.timezone
          ? hash([catalog.comparisonKey, facts.timezone])
          : null,
      warnings: changed
        ? ["SEO_ORGANIC_ANALYTICS_PERMISSION_OR_BINDING_CHANGED"]
        : [
            ...new Set([
              ...(catalog?.warnings ?? []),
              ...(facts?.warnings ?? []),
            ]),
          ],
    },
    landingPages: mergeLandingPages(
      site.url,
      finalGoogle.pages,
      facts?.landingPages ?? [],
      page,
    ),
    goals: organicGoalResults(facts, catalog, mappings),
    warnings: [
      "SEO_GOOGLE_CLICKS_AND_ANALYTICS_VISITS_ARE_SEPARATE",
      "SEO_SOURCE_TIMEZONES_AND_COVERAGE_CAN_DIFFER",
      "SEO_QUERY_TO_PERSON_ATTRIBUTION_UNAVAILABLE",
      ...(mappings.some(({ entryUrl }) => entryUrl)
        ? ["SEO_GOAL_ENTRY_URL_REFERENCE_ONLY"]
        : []),
      ...(page ? ["SEO_PAGE_FILTER_ONLY_APPLIES_TO_LANDING_PAGES"] : []),
    ],
  };
}

export async function loadSeoOutcomeAnalytics(
  scope: Scope,
  websiteId: string,
  raw: SeoOutcomeQuery,
) {
  const input = seoOutcomeQuery.parse(raw);
  const actor = await currentSeoActor(scope);
  const proof = await prepareSeoPropertyProof(actor, websiteId);
  const current = await currentSeoActor(scope);
  return scopedRead(current.workspaceId, current.projectId, (tx) =>
    readSeoOutcomeAnalytics(tx, current, websiteId, input, proof),
  );
}

/** The website's stored analytics binding and canonical URL constrain this report. */
export async function loadSeoAttribution(
  scope: Scope,
  websiteId: string,
  request: Omit<WebsiteAnalyticsRequest, "source" | "attributionModel">,
) {
  async function currentBinding() {
    const current = await currentSeoActor(scope);
    return scopedRead(current.workspaceId, current.projectId, async (tx) => {
      await requireSeoAccess(tx, current, SEO_READ);
      const site = await seoSite(tx, current, websiteId);
      const binding = seoSettings.parse(
        site.intelligence?.settings ?? {},
      ).analytics;
      if (binding?.provider !== "native")
        throw new DomainError("SEO_NATIVE_ATTRIBUTION_BINDING_REQUIRED", 409);
      const page = request.page ? ownUrl(request.page, site.url) : undefined;
      return { binding, page, authority: hash([binding, site.url]) };
    });
  }
  const { binding, page, authority } = await currentBinding();
  const report = await readModuleWebsiteAnalytics(
    scope,
    "seo",
    SEO_READ,
    binding,
    {
      ...request,
      page,
      source: "organic_search",
      attributionModel: "session_source",
    },
  );
  if ((await currentBinding()).authority !== authority)
    throw new DomainError("SEO_ATTRIBUTION_BINDING_CHANGED", 409);
  if (!report.attribution)
    throw new DomainError("SEO_NATIVE_ATTRIBUTION_UNAVAILABLE", 503);
  return { attribution: report.attribution };
}
