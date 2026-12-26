import { createHash } from "node:crypto";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import {
  getSeoMatomoSummary,
  canReadSeoMatomoSummary,
  unavailableMatomoSummary,
  type AnalyticsSummary,
} from "../../platform/analytics/summary.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { DomainError } from "../../shared.ts";
import {
  persistedSeoPerformance,
  readSavedAnalysis,
} from "./intelligence-reads.ts";
import { seoSettings, type SeoSettings } from "./intelligence-contract.ts";
import {
  assertStoredSeoAccess,
  seoIdentity,
  type SeoIdentity,
} from "./intelligence-store.ts";
import { isSeoLowCtr } from "./recommendation-rules.ts";
import { requireSeoAccess } from "./gate.ts";
import { SEO_READ } from "./permissions.ts";
import { seoProviders } from "./providers.ts";
import {
  listSeoWebsites,
  readSeoPerformance,
  readSeoSitemaps,
  readSeoIndexing,
  assertSeoReportAccess,
} from "./service.ts";
import {
  resolveSeoPeriods,
  seoReportInput,
  seoReportOutput,
  SEO_RETRIEVED_ROWS,
  type SeoMetrics,
  type SeoReportInput,
  type SeoReportKind,
  type SeoReportOutput,
} from "./report-contract.ts";
import type { SeoDimension } from "./provider/types.ts";

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const clean = (value: string, limit = 512) =>
  value.replace(/\p{C}/gu, " ").slice(0, limit);
const count = (value: string | undefined) =>
  value !== undefined &&
  /^\d+$/.test(value) &&
  Number.isSafeInteger(Number(value))
    ? Number(value)
    : null;
const nullMetrics = (): SeoMetrics => ({
  clicks: null,
  impressions: null,
  ctr: null,
  position: null,
});
const metrics = (row: Partial<SeoMetrics> | undefined): SeoMetrics | null =>
  row
    ? {
        clicks: row.clicks ?? null,
        impressions: row.impressions ?? null,
        ctr: row.ctr ?? null,
        position: row.position ?? null,
      }
    : null;
const change = (
  current: SeoMetrics,
  previous: SeoMetrics | null,
): SeoMetrics | null =>
  previous
    ? (Object.fromEntries(
        (Object.keys(current) as (keyof SeoMetrics)[]).map((key) => [
          key,
          current[key] === null || previous[key] === null
            ? null
            : current[key]! - previous[key]!,
        ]),
      ) as SeoMetrics)
    : null;

function dimensionFor(
  kind: SeoReportKind,
  input: SeoReportInput,
): SeoDimension | null {
  if (kind === "overview" || kind === "keywords") return "query";
  if (kind === "pages") return "page";
  if (kind === "countries") return "country";
  if (kind === "devices") return "device";
  return kind === "search_performance" ? (input.dimension ?? "date") : null;
}

/** Only known, content-free provider codes cross the read boundary. Auth refusals still throw. */
const recoverable = new Set([
  "SEO_CONNECTION_NOT_FOUND",
  "SEO_CONNECTION_RECONNECT_REQUIRED",
  "SEO_APP_NOT_CONFIGURED",
  "SEO_APP_NOT_FOUND",
  "SEO_PROVIDER_NOT_FOUND",
  "SEO_PROPERTY_NOT_BOUND",
  "SEO_PROPERTY_NOT_AVAILABLE",
  "SEO_PROVIDER_RATE_LIMITED",
  "SEO_RATE_LIMITED",
  "SEO_PROVIDER_UNAVAILABLE",
  "SEO_PROVIDER_ERROR",
  "SEO_PROVIDER_RESPONSE_INVALID",
  "SEO_GOOGLE_REQUEST_FAILED",
  "SEO_GOOGLE_RESPONSE_INVALID",
  "SEO_GOOGLE_RATE_LIMITED",
  "SEO_GOOGLE_AUTH_REQUIRED",
  "SEO_GOOGLE_FORBIDDEN",
  "SEO_CONNECTION_UNAVAILABLE",
  "SEO_PROVIDER_CAPABILITY_UNAVAILABLE",
  "SEO_WEBSITE_REQUIRED",
  "SEO_PROPERTY_NOT_LINKED",
  "SEO_PROPERTY_INACCESSIBLE",
  "SEO_GOOGLE_UNAVAILABLE",
  "SEO_PROVIDER_SITEMAPS_UNSUPPORTED",
  "SEO_PROVIDER_INSPECTION_UNSUPPORTED",
  "SEO_GOOGLE_SCOPE_MISSING",
  "SEO_GOOGLE_APP_INVALID",
  "SEO_GOOGLE_APP_NOT_GRANTED",
  "SEO_GOOGLE_OAUTH_FAILED",
]);
function safeProviderError(error: unknown): {
  code: string;
  retryable: boolean;
} {
  if (!(error instanceof DomainError)) throw error;
  if (!recoverable.has(error.code)) throw error;
  return {
    code: error.code,
    retryable: /RATE_LIMIT|UNAVAILABLE|REQUEST_FAILED/.test(error.code),
  };
}

function base(
  scope: Scope,
  kind: SeoReportKind,
  input: SeoReportInput,
): SeoReportOutput {
  const { period, comparisonPeriod } = resolveSeoPeriods(input);
  return {
    schemaVersion: 1,
    projectId: scope.projectId,
    report: kind,
    provider: input.provider,
    websiteId: input.websiteId ?? null,
    propertyId: null,
    ...period,
    dimension: dimensionFor(kind, input),
    period,
    comparisonPeriod,
    metrics: null,
    comparisonMetrics: null,
    rows: [],
    pagination: {
      limit: input.limit,
      nextCursor: null,
      hasMore: false,
      retrievedRows: 0,
      sortBy: input.sortBy,
      sortOrder: input.sortOrder,
      sortScope: "retrieved_rows",
    },
    freshness: {
      queriedAt: new Date().toISOString(),
      fetchedAt: null,
      dataThrough: null,
      lastSyncedAt: null,
      cached: false,
    },
    completeness: { state: "not_applicable", reasons: [] },
    warnings: [],
    status: "ok",
    error: null,
    data: {},
  };
}
function unavailable(
  result: SeoReportOutput,
  error: { code: string; retryable: boolean },
) {
  result.status = "unavailable";
  result.metrics = null;
  result.comparisonMetrics = null;
  result.rows = [];
  result.error = error;
  result.completeness = { state: "unavailable", reasons: [error.code] };
  return result;
}

/** Bounded sorting over retrieved rows; this never claims a globally complete Search Console export. */
export function paginateSeoRows(
  rows: SeoReportOutput["rows"],
  input: SeoReportInput,
  identity: unknown,
  rowSize?: (row: SeoReportOutput["rows"][number]) => number,
  pageBytes = 32 * 1024,
): {
  rows: SeoReportOutput["rows"];
  pagination: SeoReportOutput["pagination"];
} {
  const fingerprint = hash(identity);
  const dataset = hash(rows);
  let offset = 0;
  if (input.cursor) {
    try {
      const parsed = JSON.parse(
        Buffer.from(input.cursor, "base64url").toString("utf8"),
      );
      if (
        parsed.v !== 1 ||
        parsed.f !== fingerprint ||
        parsed.d !== dataset ||
        !Number.isInteger(parsed.o) ||
        parsed.o < 1 ||
        parsed.o >= rows.length
      )
        throw new Error();
      offset = parsed.o;
    } catch {
      throw new DomainError("SEO_CURSOR_INVALID_OR_EXPIRED", 400);
    }
  }
  const value = (row: SeoReportOutput["rows"][number]) => {
    if (input.sortBy === "key") return row.keys.join("\u0000");
    if (input.sortBy.endsWith("Change"))
      return (
        row.change?.[input.sortBy.replace("Change", "") as keyof SeoMetrics] ??
        null
      );
    return row[input.sortBy as keyof SeoMetrics];
  };
  const sorted = [...rows].sort((a, b) => {
    const av = value(a),
      bv = value(b);
    if (av === null && bv !== null) return 1;
    if (bv === null && av !== null) return -1;
    const order =
      typeof av === "number" && typeof bv === "number"
        ? av - bv
        : String(av ?? "").localeCompare(String(bv ?? ""), "en");
    return (
      (input.sortOrder === "asc" ? order : -order) ||
      a.keys.join("\u0000").localeCompare(b.keys.join("\u0000"), "en")
    );
  });
  // Leave headroom for metadata, totals and optional source summaries in MCP's response limit.
  const selected: typeof rows = [];
  let bytes = 0;
  for (const row of sorted.slice(offset, offset + input.limit)) {
    const size = rowSize
      ? rowSize(row)
      : Buffer.byteLength(JSON.stringify(row));
    if (selected.length && bytes + size > pageBytes) break;
    selected.push(row);
    bytes += size;
  }
  const next = offset + selected.length;
  const hasMore = next < sorted.length;
  return {
    rows: selected,
    pagination: {
      limit: input.limit,
      hasMore,
      nextCursor: hasMore
        ? Buffer.from(
            JSON.stringify({ v: 1, f: fingerprint, d: dataset, o: next }),
          ).toString("base64url")
        : null,
      retrievedRows: sorted.length,
      sortBy: input.sortBy,
      sortOrder: input.sortOrder,
      sortScope: "retrieved_rows",
    },
  };
}

async function integrations(scope: Scope, result: SeoReportOutput) {
  result.data.integrations = await scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      const websites = await listSeoWebsites(tx, scope);
      const providers = [];
      let bindingsLeft = 50;
      let bindingBytes = 0;
      for (const provider of seoProviders) {
        const status = await provider.status(tx, scope);
        const available = new Set(
          status.connections.filter((c) => !c.unavailable).map((c) => c.id),
        );
        const bindings = websites.flatMap((website) =>
          website.properties
            .filter((p) => p.provider === provider.id)
            .map((p) => ({
              websiteId: website.id,
              propertyId: clean(p.propertyId),
              available: available.has(p.connectionId),
            })),
        );
        const visibleBindings: typeof bindings = [];
        for (const binding of bindings.slice(0, bindingsLeft)) {
          const bytes = Buffer.byteLength(JSON.stringify(binding));
          if (bindingBytes + bytes > 24 * 1024) break;
          visibleBindings.push(binding);
          bindingBytes += bytes;
        }
        bindingsLeft -= visibleBindings.length;
        if (visibleBindings.length < bindings.length) {
          result.warnings.push("INTEGRATION_BINDINGS_BOUNDED_TO_50_AND_24_KIB");
          result.status = "partial";
          result.completeness = {
            state: "partial",
            reasons: ["RESPONSE_BOUND"],
          };
        }
        providers.push({
          provider: provider.id,
          appReady: status.appReady,
          configuredConnections: status.connections.length,
          availableConnections: available.size,
          websiteBindings: visibleBindings,
          verification: "configuration_only" as const,
        });
      }
      return providers;
    },
  );
  result.warnings.push("INTEGRATION_CONFIGURATION_IS_NOT_A_LIVE_TOKEN_CHECK");
}

async function matomo(scope: Scope, result: SeoReportOutput) {
  let binding: SeoSettings["matomo"] = null;
  const read = (period: { startDate: string; endDate: string }) =>
    scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireSeoAccess(tx, scope, SEO_READ);
      const setting =
        result.websiteId && tx.seoWebsiteIntelligence
          ? await tx.seoWebsiteIntelligence.findUnique({
              where: {
                workspaceId_projectId_websiteId: {
                  workspaceId: scope.workspaceId,
                  projectId: scope.projectId,
                  websiteId: result.websiteId,
                },
              },
            })
          : null;
      const current = seoSettings.parse(setting?.settings ?? {}).matomo;
      if (period === result.period) binding = current;
      else if (hash(binding) !== hash(current))
        return unavailableMatomoSummary("MATOMO_MAPPING_CHANGED");
      return binding
        ? getSeoMatomoSummary(tx, scope, period, binding)
        : getSeoMatomoSummary(tx, scope, period);
    });
  result.data.matomo = await read(result.period);
  if (result.comparisonPeriod)
    result.data.matomoComparison = await read(result.comparisonPeriod);
  result.warnings.push(
    "MATOMO_VISITORS_AND_SEARCH_CONSOLE_CLICKS_ARE_DIFFERENT_METRICS",
  );
  return binding;
}

function hasMatomoSourceFacts(summary?: AnalyticsSummary) {
  if (!summary) return false;
  const neutral =
    summary.state === "unconfigured" ||
    summary.state === "auth_error" ||
    summary.state === "permission_denied";
  return (
    !neutral ||
    summary.available ||
    summary.coverage != null ||
    summary.dataThrough != null ||
    summary.lastSyncedAt != null ||
    summary.groups.length > 0 ||
    summary.landingPages.length > 0 ||
    !!summary.searchEngines?.length ||
    Object.values(summary.metrics).some((metric) => metric != null)
  );
}

/** Shared service for assistant, configured agents and MCP. No writes or crawling are initiated. */
export async function readSeoReport(
  scope: Scope,
  kind: SeoReportKind,
  raw: unknown,
  options: { compactAgentPage?: boolean } = {},
): Promise<SeoReportOutput> {
  const parsed = seoReportInput.parse(raw);
  const input = options.compactAgentPage ? { ...parsed, limit: Math.min(parsed.limit, 8) } : parsed;
  const pageBytes = options.compactAgentPage ? 5600 : undefined;
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("NOT_FOUND", 404);
  scope = current;
  const result = base(scope, kind, input);
  let authorizationFingerprint: string | undefined;
  let storedIdentity: SeoIdentity | undefined;
  const recordAuthorization = (fingerprint: string) => {
    if (
      authorizationFingerprint !== undefined &&
      fingerprint !== authorizationFingerprint
    )
      throw new DomainError("SEO_PROPERTY_CHANGED", 409);
    authorizationFingerprint = fingerprint;
  };
  // All report paths, including stored analyses, require current SEO access.
  const websites = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    listSeoWebsites(tx, scope),
  );
  if (input.websiteId && !websites.some((w) => w.id === input.websiteId))
    throw new DomainError("SEO_WEBSITE_NOT_FOUND", 404);
  if (kind === "indexing" && !input.page)
    throw new DomainError("SEO_INSPECTION_URL_REQUIRED", 400);
  if (
    ![
      "overview",
      "search_performance",
      "keywords",
      "pages",
      "countries",
      "devices",
    ].includes(kind)
  ) {
    if (
      (input.cursor &&
        !["sitemaps", "audit", "recommendations"].includes(kind)) ||
      input.query ||
      input.country ||
      input.device ||
      input.dimension ||
      input.comparePrevious ||
      input.compareStartDate ||
      input.startDate ||
      input.endDate
    ) {
      result.warnings.push(
        "SEARCH_FILTERS_AND_PERIODS_DO_NOT_APPLY_TO_THIS_REPORT",
      );
    }
  }
  if (kind === "integrations_get") {
    await integrations(scope, result);
  } else {
    const matching = websites.filter((w) =>
      w.properties.some((p) => p.provider === input.provider),
    );
    const website = input.websiteId
      ? websites.find((w) => w.id === input.websiteId)
      : matching.length === 1
        ? matching[0]
        : undefined;
    if (!website) {
      unavailable(result, {
        code:
          matching.length > 1
            ? "SEO_WEBSITE_SELECTION_REQUIRED"
            : "SEO_WEBSITE_NOT_CONFIGURED",
        retryable: false,
      });
    } else {
      result.websiteId = website.id;
      result.propertyId =
        website.properties.find((p) => p.provider === input.provider)
          ?.propertyId ?? null;
      try {
        if (kind === "audit" || kind === "recommendations") {
          const saved = await readSavedAnalysis(scope, website.id, kind, input);
          const records = saved.records.map(
            (row) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>,
          );
          const byId = new Map(records.map((row) => [String(row.id), row]));
          const items = records.map((row) => ({
            ...nullMetrics(),
            keys: [String(row.id)],
            comparison: null,
            change: null,
            signals: [],
          }));
          const page = paginateSeoRows(
            items,
            { ...input, sortBy: "key" },
            {
              ...scope,
              websiteId: website.id,
              kind,
              provider: input.provider,
              severity: input.severity,
              priority: input.priority,
              category: input.category,
              status: input.recommendationStatus,
              records: hash(records),
            },
            (row) => Buffer.byteLength(JSON.stringify(byId.get(row.keys[0]!))),
            pageBytes,
          );
          result.pagination = page.pagination;
          result.data.records = page.rows.map((row) => byId.get(row.keys[0]!)!);
          result.data.lastAnalysisAt = saved.lastAnalysisAt;
          storedIdentity = saved.identity;
          if ("auditCoverage" in saved && saved.auditCoverage)
            result.data.auditCoverage = saved.auditCoverage;
          result.freshness.source = "persisted";
          if (!records.length) result.warnings.push("SEO_SAVED_ANALYSIS_EMPTY");
          result.status = "ok";
        } else if (kind === "sitemaps") {
          const report = await readSeoSitemaps(
            scope,
            website.id,
            input.provider,
          );
          recordAuthorization(report.authorizationFingerprint);
          const hasDeprecatedIndexedCount =
            report.provider === "google-search-console";
          const normalized = report.sitemaps.map((sitemap) => ({
            path: clean(sitemap.path),
            lastSubmitted:
              sitemap.lastSubmitted === undefined
                ? null
                : clean(sitemap.lastSubmitted, 64),
            lastDownloaded:
              sitemap.lastDownloaded === undefined
                ? null
                : clean(sitemap.lastDownloaded, 64),
            isPending: sitemap.isPending ?? null,
            isSitemapsIndex: sitemap.isSitemapsIndex ?? null,
            type: sitemap.type === undefined ? null : clean(sitemap.type, 64),
            warnings: count(sitemap.warnings),
            errors: count(sitemap.errors),
            contents: (sitemap.contents ?? []).slice(0, 10).map((content) => ({
              type: content.type === undefined ? null : clean(content.type, 64),
              submitted: count(content.submitted),
              indexed: hasDeprecatedIndexedCount
                ? null
                : count(content.indexed),
            })),
          }));
          const normalizedByPath = new Map(
            report.sitemaps.map((sitemap, index) => [
              sitemap.path,
              normalized[index]!,
            ]),
          );
          const syntheticRows = report.sitemaps.map((sitemap) => ({
            ...nullMetrics(),
            keys: [sitemap.path],
            comparison: null,
            change: null,
            signals: [],
          }));
          const paged = paginateSeoRows(
            syntheticRows,
            { ...input, sortBy: "key" },
            {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              websiteId: website.id,
              provider: input.provider,
              kind,
              sortOrder: input.sortOrder,
            },
            (row) =>
              Buffer.byteLength(
                JSON.stringify(normalizedByPath.get(row.keys[0]!)),
              ),
            pageBytes,
          );
          result.pagination = paged.pagination;
          result.data.sitemaps = paged.rows.map((row) =>
            normalizedByPath.get(row.keys[0]!)!,
          );
          result.warnings.push("SITEMAPS_SORTED_BY_PATH_TEXT_FIELDS_BOUNDED");
          result.freshness.fetchedAt = report.fetchedAt;
          result.freshness.cached = report.cached;
          result.warnings.push(
            "SITEMAP_STATUS_IS_NOT_A_SITEWIDE_INDEX_COVERAGE_REPORT",
          );
          if (hasDeprecatedIndexedCount)
            result.warnings.push("GOOGLE_SITEMAP_INDEXED_COUNT_DEPRECATED");
        } else if (kind === "indexing") {
          const report = await readSeoIndexing(
            scope,
            website.id,
            input.page!,
            input.provider,
          );
          recordAuthorization(report.authorizationFingerprint);
          const inspection = report.inspection.indexStatusResult;
          const field = (value: string | undefined) =>
            value === undefined ? null : clean(value, 256);
          result.data.inspection = {
            url: clean(input.page!, 256),
            verdict: field(inspection?.verdict),
            coverageState: field(inspection?.coverageState),
            robotsTxtState: field(inspection?.robotsTxtState),
            indexingState: field(inspection?.indexingState),
            pageFetchState: field(inspection?.pageFetchState),
            lastCrawlTime: field(inspection?.lastCrawlTime),
            googleCanonical: field(inspection?.googleCanonical),
            userCanonical: field(inspection?.userCanonical),
            crawledAs: field(inspection?.crawledAs),
            sitemap: (inspection?.sitemap ?? [])
              .slice(0, 8)
              .map((value) => clean(value, 256)),
            referringUrls: (inspection?.referringUrls ?? [])
              .slice(0, 8)
              .map((value) => clean(value, 256)),
          };
          result.warnings.push(
            "INSPECTION_TEXT_FIELDS_MAX_256_CHARACTERS_REFERENCES_MAX_8",
          );
          result.freshness.fetchedAt = report.fetchedAt;
          result.freshness.cached = report.cached;
          result.freshness.dataThrough =
            inspection?.lastCrawlTime &&
            Number.isFinite(Date.parse(inspection.lastCrawlTime))
              ? new Date(inspection.lastCrawlTime).toISOString()
              : null;
          result.completeness = {
            state: "partial",
            reasons: ["SINGLE_URL_LAST_KNOWN_GOOGLE_INDEX_STATE"],
          };
          result.warnings.push(
            "NOT_A_LIVE_URL_TEST_OR_SITEWIDE_INDEXING_OVERVIEW",
          );
        } else {
          const canUseStored =
            result.dimension === "date" &&
            input.searchType === "web" &&
            !input.country &&
            !input.device &&
            !input.query &&
            !input.page;
          if (input.source === "persisted") {
            if (!canUseStored)
              throw new DomainError("SEO_PERSISTED_REPORT_UNSUPPORTED", 400);
            storedIdentity = await applyPersistedPerformance(
              scope,
              website.id,
              kind,
              input,
              result,
              false,
              pageBytes,
            );
          } else {
            try {
              await performance(
                scope,
                website.id,
                kind,
                input,
                result,
                recordAuthorization,
                pageBytes,
              );
            } catch (error) {
              const safe = safeProviderError(error);
              if (input.source !== "auto" || !canUseStored || !safe.retryable)
                throw error;
              storedIdentity = await applyPersistedPerformance(
                scope,
                website.id,
                kind,
                input,
                result,
                true,
                pageBytes,
              );
            }
          }
        }
      } catch (error) {
        unavailable(result, safeProviderError(error));
      }
    }
  }
  let matomoBinding: SeoSettings["matomo"] = null;
  if (input.includeMatomo) {
    matomoBinding = await matomo(scope, result);
    if (
      matomoBinding &&
      !input.country &&
      !input.device &&
      !input.query &&
      input.searchType === "web"
    ) {
      const byUrl = new Map(
        result.data.matomo?.landingPages.map(({ page, sessions }) => [
          page,
          sessions,
        ]),
      );
      const pages = input.page
        ? [{ page: input.page, clicks: result.metrics?.clicks ?? null }]
        : result.dimension === "page"
          ? result.rows.map((row) => ({
              page: row.keys[0],
              clicks: row.clicks,
            }))
          : [];
      const matches = pages.flatMap(({ page, clicks }) => {
        const url = page ? URL.parse(page) : null;
        if (!url || url.hash || url.search || !byUrl.has(url.href)) return [];
        return [
          {
            page: url.href,
            googleClicks: clicks,
            matomoVisits: byUrl.get(url.href) ?? null,
          },
        ];
      });
      if (matches.length)
        result.data.matomoLandingPageMatches = matches.slice(0, 10);
    }
    if (
      input.country ||
      input.device ||
      input.query ||
      input.page ||
      input.searchType !== "web"
    )
      result.warnings.push("MATOMO_SEARCH_FILTERS_NOT_APPLIED");
    result.warnings.push(
      "MATOMO_REPORT_TIMEZONE_CAN_DIFFER_FROM_SEARCH_CONSOLE_PACIFIC_TIME",
    );
  }
  if (
    authorizationFingerprint &&
    result.status !== "unavailable" &&
    result.websiteId
  ) {
    const performanceReport =
      result.freshness.source !== "persisted" &&
      result.dimension !== null &&
      input.searchType === "web";
    const lastSyncedAt = await assertSeoReportAccess(
      scope,
      result.websiteId,
      input.provider,
      authorizationFingerprint,
      performanceReport,
    );
    if (performanceReport) result.freshness.lastSyncedAt = lastSyncedAt ?? null;
  }
  if (storedIdentity && input.includeMatomo)
    await assertStoredSeoAccess(scope, storedIdentity);
  // Recheck activation on local-only paths and after optional source reads as well.
  const after = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!after) throw new DomainError("NOT_FOUND", 404);
  await scoped(after.workspaceId, after.projectId, async (tx) => {
    const currentWebsites = await listSeoWebsites(tx, after);
    if (storedIdentity) {
      const { identity } = await seoIdentity(
        tx,
        after,
        storedIdentity.websiteId,
        storedIdentity.provider,
      );
      if (identity.bindingId !== storedIdentity.bindingId)
        throw new DomainError("SEO_PROPERTY_CHANGED", 409);
    }
    const currentMatomo =
      result.websiteId && input.includeMatomo && tx.seoWebsiteIntelligence
        ? seoSettings.parse(
            (
              await tx.seoWebsiteIntelligence.findUnique({
                where: {
                  workspaceId_projectId_websiteId: {
                    workspaceId: after.workspaceId,
                    projectId: after.projectId,
                    websiteId: result.websiteId,
                  },
                },
              })
            )?.settings ?? {},
          ).matomo
        : null;
    if (
      input.includeMatomo &&
      (hash(currentMatomo) !== hash(matomoBinding) ||
        ((hasMatomoSourceFacts(result.data.matomo) ||
          hasMatomoSourceFacts(result.data.matomoComparison)) &&
          !(await canReadSeoMatomoSummary(
            tx,
            after,
            matomoBinding ?? undefined,
          ))))
    ) {
      delete result.data.matomoLandingPageMatches;
      result.data.matomo = unavailableMatomoSummary(
        "MATOMO_PERMISSION_OR_MAPPING_CHANGED",
        "permission_denied",
      );
      if (result.data.matomoComparison)
        result.data.matomoComparison = unavailableMatomoSummary(
          "MATOMO_PERMISSION_OR_MAPPING_CHANGED",
          "permission_denied",
        );
    }
    if (result.websiteId && result.propertyId) {
      const beforeBinding = websites
        .find((w) => w.id === result.websiteId)
        ?.properties.find((p) => p.provider === input.provider);
      const afterBinding = currentWebsites
        .find((w) => w.id === result.websiteId)
        ?.properties.find((p) => p.provider === input.provider);
      if (
        beforeBinding?.connectionId !== afterBinding?.connectionId ||
        beforeBinding?.propertyId !== afterBinding?.propertyId
      )
        throw new DomainError("SEO_PROPERTY_CHANGED", 409);
    }
  });
  if (result.freshness.fetchedAt && !result.freshness.source)
    result.freshness.source = result.freshness.cached ? "cache" : "live";
  return seoReportOutput.parse(result);
}

async function performance(
  scope: Scope,
  websiteId: string,
  kind: SeoReportKind,
  input: SeoReportInput,
  result: SeoReportOutput,
  recordAuthorization: (fingerprint: string) => void,
  pageBytes?: number,
) {
  const filters = {
    provider: input.provider,
    searchType: input.searchType,
    country: input.country?.toLowerCase(),
    device: input.device,
    query: input.query,
    page: input.page,
  };
  const read = async (
    period: { startDate: string; endDate: string },
    dimension: SeoDimension | null,
  ) => {
    const value = await readSeoPerformance(scope, websiteId, {
      ...filters,
      ...period,
      dimension,
      limit: dimension ? SEO_RETRIEVED_ROWS : 1,
    });
    recordAuthorization(value.authorizationFingerprint);
    if (value.propertyId !== result.propertyId)
      throw new DomainError("SEO_PROPERTY_CHANGED", 409);
    return value;
  };
  const totals = await read(result.period, null);
  result.metrics = metrics(totals.rows[0]);
  const report = await read(result.period, result.dimension);
  result.freshness.fetchedAt = report.fetchedAt;
  result.freshness.cached = totals.cached && report.cached;
  result.completeness = {
    state: "partial",
    reasons: [
      "GOOGLE_TOP_ROWS_AND_ANONYMIZED_QUERY_OMISSIONS",
      "FINAL_DATA_MAY_BE_DELAYED",
      "SORTING_ONLY_WITHIN_RETRIEVED_ROWS",
    ],
  };
  result.status = "partial";
  result.warnings.push(
    "CTR_IS_A_FRACTION_POSITION_IS_AN_AVERAGE",
    "TOTALS_ARE_QUERIED_SEPARATELY_NOT_SUMMED_FROM_ROWS",
    "LIVE_REPORT_HAS_NO_PROVIDER_DATA_WATERMARK",
    "DIMENSION_KEYS_TRIMMED_TO_256_CHARACTERS_CONTROL_CHARACTERS_REMOVED",
  );
  if (!result.metrics)
    result.warnings.push("NO_TOTALS_RETURNED_DOES_NOT_ESTABLISH_ZERO_TRAFFIC");
  if (report.rows.length >= SEO_RETRIEVED_ROWS)
    result.warnings.push("RETRIEVAL_ROW_CAP_REACHED");
  let previousRows: typeof report.rows = [];
  if (result.comparisonPeriod) {
    try {
      const previousTotals = await read(result.comparisonPeriod, null);
      result.comparisonMetrics = metrics(previousTotals.rows[0]);
      if (result.dimension !== "date") {
        const previous = await read(result.comparisonPeriod, result.dimension);
        previousRows = previous.rows;
        if (previous.rows.length >= SEO_RETRIEVED_ROWS)
          result.warnings.push("COMPARISON_RETRIEVAL_ROW_CAP_REACHED");
      }
    } catch (error) {
      const safe = safeProviderError(error);
      result.warnings.push(`COMPARISON_UNAVAILABLE:${safe.code}`);
    }
  }
  if (result.dimension === "date" && result.comparisonPeriod)
    result.warnings.push(
      "DATE_BREAKDOWN_COMPARISON_TOTALS_ONLY_NO_RELATIVE_DAY_ALIGNMENT",
    );
  const previous = new Map(
    (result.dimension === "date" ? [] : previousRows).map((r) => [
      JSON.stringify(r.keys),
      metrics(r),
    ]),
  );
  const rows: SeoReportOutput["rows"] = report.rows.map((row) => {
    const current = metrics(row) ?? nullMetrics();
    const comparison = previous.get(JSON.stringify(row.keys)) ?? null;
    const delta = change(current, comparison);
    const signals: SeoReportOutput["rows"][number]["signals"] = [];
    if (kind === "keywords" || kind === "overview") {
      if (delta?.clicks != null && delta.clicks > 0)
        signals.push("rising_clicks");
      if (delta?.clicks != null && delta.clicks < 0)
        signals.push("falling_clicks");
      if (delta?.position != null && delta.position < 0)
        signals.push("improving_position");
      if (delta?.position != null && delta.position > 0)
        signals.push("declining_position");
      if (isSeoLowCtr(current)) signals.push("high_impressions_low_ctr");
    }
    return {
      ...current,
      keys: row.keys.map((key) => clean(key, 256)),
      comparison,
      change: delta,
      signals,
    };
  });
  if (kind === "keywords" || kind === "overview")
    result.warnings.push(
      "LOW_CTR_SIGNAL_HEURISTIC_IMPRESSIONS_GE_100_CTR_LT_0_02",
    );
  if (result.comparisonPeriod)
    result.warnings.push("MISSING_COMPARISON_ROWS_ARE_UNKNOWN_NOT_ZERO");
  const { cursor: _cursor, limit: _limit, ...identity } = input;
  Object.assign(
    result,
    paginateSeoRows(rows, input, {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      userId: scope.userId,
      websiteId,
      kind,
      input: identity,
      period: result.period,
      comparisonPeriod: result.comparisonPeriod,
    }, undefined, pageBytes),
  );
}

async function applyPersistedPerformance(
  scope: Scope,
  websiteId: string,
  kind: SeoReportKind,
  input: SeoReportInput,
  result: SeoReportOutput,
  fallback: boolean,
  pageBytes?: number,
) {
  const { identity, current, previous, lastSyncedAt } =
    await persistedSeoPerformance(
      scope,
      websiteId,
      input.provider,
      result.period,
      result.comparisonPeriod,
    );
  result.metrics = current.metrics;
  result.comparisonMetrics = previous?.metrics ?? null;
  result.partialMetrics = current.partialMetrics;
  if (previous) result.comparisonPartialMetrics = previous.partialMetrics;
  result.freshness = {
    ...result.freshness,
    fetchedAt: current.fetchedAt,
    cached: false,
    source: "persisted",
    lastSyncedAt,
    stale:
      fallback ||
      !lastSyncedAt ||
      Date.now() - Date.parse(lastSyncedAt) > 48 * 3_600_000,
    dataThrough: current.dataThrough,
  };
  result.completeness = {
    state: "partial",
    reasons: [
      "GOOGLE_FINAL_ROWS_PRESENT_ONLY",
      "POSITION_WEIGHTED_BY_IMPRESSIONS",
      ...(fallback ? ["PROVIDER_FALLBACK_STALE"] : []),
    ],
    coveredPeriod: current.coveredPeriod,
    observedDayCoverage: current.observedDayCoverage,
    missingDays: current.missingDays,
    ...(previous
      ? {
          comparisonMissingDays: previous.missingDays,
          comparisonCoveredPeriod: previous.coveredPeriod,
          comparisonObservedDayCoverage: previous.observedDayCoverage,
        }
      : {}),
  };
  result.status = "partial";
  if (!current.rows.length)
    result.warnings.push("SEO_NO_PERSISTED_ROWS_FOR_PERIOD");
  if (current.missingDays.length)
    result.warnings.push("MISSING_DAYS_DO_NOT_ESTABLISH_ZERO_TRAFFIC");
  Object.assign(
    result,
    paginateSeoRows(current.rows, input, {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      websiteId,
      kind,
      period: result.period,
      comparisonPeriod: result.comparisonPeriod,
      source: "persisted",
      sortBy: input.sortBy,
      sortOrder: input.sortOrder,
    }, undefined, pageBytes),
  );
  return identity;
}
