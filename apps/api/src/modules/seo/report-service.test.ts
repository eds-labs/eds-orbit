import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import {
  getSeoMatomoSummary,
  canReadSeoMatomoSummary,
  unavailableMatomoSummary,
} from "../../platform/analytics/summary.ts";
import { DomainError } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  listSeoWebsites,
  readSeoPerformance,
  readSeoSitemaps,
  readSeoIndexing,
  assertSeoReportAccess,
} from "./service.ts";
import {
  persistedSeoPerformance,
  readSavedAnalysis,
} from "./intelligence-reads.ts";
import { assertStoredSeoAccess, seoIdentity } from "./intelligence-store.ts";
import { paginateSeoRows, readSeoReport } from "./report-service.ts";
import {
  resolveSeoPeriods,
  seoReportInput,
  seoReportOutput,
} from "./report-contract.ts";

vi.mock("../../../../../packages/db/src/index.ts", async (original) => ({
  ...(await original<
    typeof import("../../../../../packages/db/src/index.ts")
  >()),
  scoped: vi.fn((_workspace, _project, run) => run({})),
}));
vi.mock("../../platform/tenancy/member-scope.ts", async (original) => ({
  ...(await original<
    typeof import("../../platform/tenancy/member-scope.ts")
  >()),
  actorScope: vi.fn(),
}));
vi.mock("../../platform/analytics/summary.ts", async (original) => ({
  ...(await original<typeof import("../../platform/analytics/summary.ts")>()),
  getSeoMatomoSummary: vi.fn(),
  canReadSeoMatomoSummary: vi.fn(),
}));
vi.mock("./service.ts", async (original) => ({
  ...(await original<typeof import("./service.ts")>()),
  listSeoWebsites: vi.fn(),
  readSeoPerformance: vi.fn(),
  readSeoSitemaps: vi.fn(),
  readSeoIndexing: vi.fn(),
  assertSeoReportAccess: vi.fn(),
}));
vi.mock("./intelligence-reads.ts", async (original) => ({
  ...(await original<typeof import("./intelligence-reads.ts")>()),
  readSavedAnalysis: vi.fn(),
  persistedSeoPerformance: vi.fn(),
}));
vi.mock("./intelligence-store.ts", async (original) => ({
  ...(await original<typeof import("./intelligence-store.ts")>()),
  assertStoredSeoAccess: vi.fn(),
  seoIdentity: vi.fn(),
}));
vi.mock("./gate.ts", async (original) => ({
  ...(await original<typeof import("./gate.ts")>()),
  requireSeoAccess: vi.fn(),
}));

const scope: Scope = {
  workspaceId: "00000000-0000-4000-8000-000000000001",
  projectId: "00000000-0000-4000-8000-000000000002",
  userId: "synthetic-user",
  role: "viewer",
};
const websiteId = "00000000-0000-4000-8000-000000000003";
const connectionId = "00000000-0000-4000-8000-000000000004";
const identity = {
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
  provider: "google-search-console",
  websiteId,
  bindingId: "00000000-0000-4000-8000-000000000005",
};
const propertyId = "sc-domain:familyplan.example.invalid";
const dates = { startDate: "2026-11-08", endDate: "2026-11-14" };
const site = {
  id: websiteId,
  name: "Synthetic FamilyPlan",
  url: "https://familyplan.example.invalid/",
  properties: [{ provider: "google-search-console", propertyId, connectionId }],
};
const measure = { clicks: 10, impressions: 1000, ctr: 0.01, position: 5 };
const report = (rows: Array<{ keys: string[] } & typeof measure>) => ({
  websiteId,
  propertyId,
  provider: "google-search-console",
  ...dates,
  dimension: null,
  fetchedAt: "2026-11-29T10:00:00.000Z",
  cached: false,
  authorizationFingerprint: "synthetic-credential-binding",
  rows,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readSavedAnalysis).mockResolvedValue({
    identity,
    records: [],
    lastAnalysisAt: null,
  });
  vi.mocked(assertStoredSeoAccess).mockResolvedValue(undefined);
  vi.mocked(seoIdentity).mockResolvedValue({ identity } as Awaited<
    ReturnType<typeof seoIdentity>
  >);
  vi.mocked(actorScope).mockResolvedValue(scope);
  vi.mocked(assertSeoReportAccess).mockResolvedValue(null);
  vi.mocked(canReadSeoMatomoSummary).mockResolvedValue(true);
  vi.mocked(listSeoWebsites).mockImplementation(async (_tx, current) => {
    if (current.moduleRoles?.seo === "none")
      throw new DomainError("PERMISSION_DENIED", 403);
    return [site];
  });
  vi.mocked(requireSeoAccess).mockResolvedValue(
    {} as Awaited<ReturnType<typeof requireSeoAccess>>,
  );
  vi.mocked(readSeoPerformance).mockImplementation(
    async (_scope, _websiteId, input) =>
      report(
        input.dimension
          ? [{ keys: ["family planner"], ...measure }]
          : [{ keys: [], ...measure }],
      ),
  );
});

describe("SEO report contracts and periods", () => {
  it.each([7, 28, 90] as const)(
    "resolves %i days and previous period using Pacific calendar",
    (preset) => {
      const result = resolveSeoPeriods(
        seoReportInput.parse({ preset, comparePrevious: true }),
        new Date("2026-11-29T01:00:00Z"),
      );
      expect(result.period.endDate).toBe("2026-11-27");
      expect(
        (Date.parse(result.period.endDate) -
          Date.parse(result.period.startDate)) /
          86400000 +
          1,
      ).toBe(preset);
      expect(Date.parse(result.comparisonPeriod!.endDate) + 86400000).toBe(
        Date.parse(result.period.startDate),
      );
      expect(
        (Date.parse(result.comparisonPeriod!.endDate) -
          Date.parse(result.comparisonPeriod!.startDate)) /
          86400000 +
          1,
      ).toBe(preset);
    },
  );
  it("rejects incomplete and impossible dates, conflicting comparisons and unscoped additions", () => {
    for (const input of [
      { startDate: "2026-11-01" },
      { compareEndDate: "2026-11-01" },
      { startDate: "2026-02-30", endDate: "2026-03-01" },
      { startDate: "2026-01-01", endDate: "2026-05-01" },
      {
        ...dates,
        comparePrevious: true,
        compareStartDate: dates.startDate,
        compareEndDate: dates.endDate,
      },
      { projectId: scope.projectId },
      { sortBy: "clicksChange" },
      { country: "DE" },
    ]) {
      expect(seoReportInput.safeParse(input).success).toBe(false);
    }
  });
});

describe("shared project SEO reports", () => {
  it("uses independent totals, exact filters, comparison deltas and low-CTR signals", async () => {
    vi.mocked(readSeoPerformance).mockImplementation(
      async (_scope, _id, input) => {
        const previous = input.startDate === "2026-11-01";
        return report(
          input.dimension
            ? [
                {
                  keys: ["family\u0002 planner"],
                  ...measure,
                  clicks: previous ? 3 : 10,
                  position: previous ? 8 : 5,
                },
              ]
            : [{ keys: [], ...measure, clicks: previous ? 30 : 100 }],
        );
      },
    );
    const result = await readSeoReport(scope, "keywords", {
      ...dates,
      comparePrevious: true,
      country: "DEU",
      device: "MOBILE",
      page: "https://familyplan.example.invalid/",
      query: "family planner",
    });
    expect(seoReportOutput.safeParse(result).success).toBe(true);
    expect(result.metrics?.clicks).toBe(100);
    expect(result.comparisonMetrics?.clicks).toBe(30);
    expect(result.rows[0]).toMatchObject({
      keys: ["family  planner"],
      clicks: 10,
      change: { clicks: 7, position: -3 },
      signals: [
        "rising_clicks",
        "improving_position",
        "high_impressions_low_ctr",
      ],
    });
    expect(vi.mocked(readSeoPerformance).mock.calls[0]?.[2]).toMatchObject({
      dimension: null,
      country: "deu",
      device: "MOBILE",
      query: "family planner",
      limit: 1,
    });
    expect(result.freshness.dataThrough).toBeNull();
    expect(result.freshness.lastSyncedAt).toBeNull();
  });
  it("never invents zero totals or zero comparison rows", async () => {
    vi.mocked(readSeoPerformance).mockImplementation(
      async (_scope, _id, input) =>
        report(
          input.dimension && input.startDate === dates.startDate
            ? [{ keys: ["new query"], ...measure }]
            : [],
        ),
    );
    const result = await readSeoReport(scope, "keywords", {
      ...dates,
      comparePrevious: true,
    });
    expect(result.metrics).toBeNull();
    expect(result.comparisonMetrics).toBeNull();
    expect(result.rows[0]?.comparison).toBeNull();
    expect(result.rows[0]?.change).toBeNull();
    expect(result.warnings).toContain(
      "NO_TOTALS_RETURNED_DOES_NOT_ESTABLISH_ZERO_TRAFFIC",
    );
  });
  it("returns safe unavailable state for missing integrations and provider errors", async () => {
    vi.mocked(listSeoWebsites).mockResolvedValueOnce([]);
    expect(await readSeoReport(scope, "overview", dates)).toMatchObject({
      status: "unavailable",
      metrics: null,
      error: { code: "SEO_WEBSITE_NOT_CONFIGURED" },
    });
    vi.mocked(readSeoPerformance).mockRejectedValueOnce(
      new DomainError("SEO_CONNECTION_RECONNECT_REQUIRED", 409),
    );
    expect(await readSeoReport(scope, "overview", dates)).toMatchObject({
      status: "unavailable",
      metrics: null,
      error: { code: "SEO_CONNECTION_RECONNECT_REQUIRED", retryable: false },
    });
    vi.mocked(readSeoPerformance).mockRejectedValueOnce(
      new DomainError("PERMISSION_DENIED", 403),
    );
    await expect(readSeoReport(scope, "overview", dates)).rejects.toMatchObject(
      { code: "PERMISSION_DENIED" },
    );
  });
  it.each(["audit", "recommendations"] as const)(
    "returns an empty %s report without starting an analysis",
    async (kind) => {
      const result = await readSeoReport(scope, kind, {});
      expect(result.status).toBe("ok");
      expect(result.data.records).toEqual([]);
      expect(result.data.lastAnalysisAt).toBeNull();
      expect(result.warnings).toContain("SEO_SAVED_ANALYSIS_EMPTY");
      expect(readSeoPerformance).not.toHaveBeenCalled();
    },
  );
  it("checks current roles at entry and before return even for local-only reports", async () => {
    vi.mocked(actorScope)
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce({ ...scope, moduleRoles: { seo: "none" } });
    await expect(readSeoReport(scope, "audit", {})).rejects.toMatchObject({
      code: "PERMISSION_DENIED",
    });
    vi.mocked(actorScope).mockResolvedValueOnce(null);
    await expect(readSeoReport(scope, "audit", {})).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("rejects property changes between aggregate and breakdown reads", async () => {
    vi.mocked(readSeoPerformance)
      .mockResolvedValueOnce(report([{ keys: [], ...measure }]))
      .mockResolvedValueOnce({
        ...report([]),
        propertyId: "sc-domain:changed.invalid",
      });
    await expect(readSeoReport(scope, "overview", dates)).rejects.toMatchObject(
      { code: "SEO_PROPERTY_CHANGED" },
    );
  });
  it("never releases assembled provider data after its final connection grant is revoked", async () => {
    vi.mocked(assertSeoReportAccess).mockRejectedValueOnce(
      new DomainError("SEO_CONNECTION_NOT_FOUND", 404),
    );
    await expect(readSeoReport(scope, "overview", dates)).rejects.toMatchObject(
      { code: "SEO_CONNECTION_NOT_FOUND" },
    );
    expect(assertSeoReportAccess).toHaveBeenCalledWith(
      scope,
      websiteId,
      "google-search-console",
      "synthetic-credential-binding",
      true,
    );
  });
  it("separates local import time from live and cached provider freshness", async () => {
    const sync = "2026-11-29T08:00:00.000Z";
    vi.mocked(assertSeoReportAccess).mockResolvedValue(sync);
    const live = await readSeoReport(scope, "search_performance", dates);
    expect(live.freshness).toMatchObject({
      source: "live",
      dataThrough: null,
      lastSyncedAt: sync,
    });
    vi.mocked(readSeoPerformance).mockImplementation(async () => ({
      ...report([{ keys: [], ...measure }]),
      cached: true,
    }));
    const cached = await readSeoReport(scope, "search_performance", dates);
    expect(cached.freshness).toMatchObject({
      source: "cache",
      dataThrough: null,
      lastSyncedAt: sync,
    });
  });
  it("rechecks the live fingerprint and exact stored revision after a retryable fallback", async () => {
    vi.mocked(readSeoPerformance)
      .mockResolvedValueOnce(report([{ keys: [], ...measure }]))
      .mockRejectedValueOnce(new DomainError("SEO_GOOGLE_UNAVAILABLE", 503));
    vi.mocked(persistedSeoPerformance).mockResolvedValueOnce({
      identity,
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
      previous: null,
      current: {
        rows: [],
        metrics: null,
        partialMetrics: null,
        missingDays: [dates.startDate],
        observedDayCoverage: "empty",
        coveredPeriod: null,
        fetchedAt: null,
        dataThrough: null,
      },
    });
    vi.mocked(seoIdentity).mockResolvedValueOnce({
      identity: { ...identity, bindingId: connectionId },
    } as Awaited<ReturnType<typeof seoIdentity>>);
    await expect(
      readSeoReport(scope, "search_performance", { ...dates, source: "auto" }),
    ).rejects.toMatchObject({
      code: "SEO_PROPERTY_CHANGED",
    });
    expect(assertSeoReportAccess).toHaveBeenCalledWith(
      scope,
      websiteId,
      identity.provider,
      "synthetic-credential-binding",
      false,
    );
  });

  it("refuses mixed credential revisions even when the property ID stays the same", async () => {
    vi.mocked(readSeoPerformance)
      .mockResolvedValueOnce(report([{ keys: [], ...measure }]))
      .mockResolvedValueOnce({
        ...report([]),
        authorizationFingerprint: "changed-credential",
      });
    await expect(readSeoReport(scope, "overview", dates)).rejects.toMatchObject(
      { code: "SEO_PROPERTY_CHANGED" },
    );
  });
  it("drops both Matomo snapshots when its final read permission is gone", async () => {
    vi.mocked(getSeoMatomoSummary).mockResolvedValue({
      source: "matomo",
      available: true,
      metrics: {
        organicVisitors: null,
        pageViews: 10,
        sessions: 5,
        conversions: null,
        averageVisitDuration: null,
        bounceRate: null,
      },
      groups: [],
      landingPages: [],
      dataThrough: null,
      lastSyncedAt: null,
      warnings: [],
    });
    vi.mocked(canReadSeoMatomoSummary).mockResolvedValueOnce(false);
    const result = await readSeoReport(scope, "overview", {
      ...dates,
      includeMatomo: true,
      comparePrevious: true,
    });
    expect(result.data.matomo).toMatchObject({
      available: false,
      metrics: { sessions: null },
    });
    expect(result.data.matomoComparison).toMatchObject({
      available: false,
      metrics: { sessions: null },
    });
  });
  it("redacts a Matomo import receipt after revocation even when metrics are unavailable", async () => {
    vi.mocked(getSeoMatomoSummary).mockResolvedValueOnce({
      ...unavailableMatomoSummary(
        "MATOMO_ORGANIC_SCHEDULE_DISABLED",
        "not_imported",
      ),
      lastSyncedAt: "2026-11-29T10:00:00.000Z",
    });
    vi.mocked(canReadSeoMatomoSummary).mockResolvedValueOnce(false);
    const result = await readSeoReport(scope, "overview", {
      ...dates,
      includeMatomo: true,
    });
    expect(result.data.matomo).toMatchObject({
      available: false,
      state: "permission_denied",
      lastSyncedAt: null,
      warnings: ["MATOMO_PERMISSION_OR_MAPPING_CHANGED"],
    });
  });

  it("retains a neutral authentication diagnosis without Matomo data", async () => {
    vi.mocked(getSeoMatomoSummary).mockResolvedValueOnce(
      unavailableMatomoSummary("MATOMO_AUTHENTICATION_FAILED", "auth_error"),
    );
    const result = await readSeoReport(scope, "overview", {
      ...dates,
      includeMatomo: true,
    });
    expect(result.data.matomo).toMatchObject({
      available: false,
      state: "auth_error",
      lastSyncedAt: null,
    });
  });

  it("normalizes sitemap counts without rounding large integers and paginates actual payload bytes", async () => {
    vi.mocked(readSeoSitemaps).mockResolvedValue({
      websiteId,
      propertyId,
      provider: "google-search-console",
      fetchedAt: "2026-11-29T10:00:00Z",
      cached: false,
      authorizationFingerprint: "synthetic-credential-binding",
      sitemaps: [
        {
          path: "https://familyplan.example.invalid/sitemap.xml",
          errors: "0",
          warnings: "9007199254740993",
          contents: [{ type: "web", submitted: "123", indexed: "0" }],
        },
      ],
    });
    const result = await readSeoReport(scope, "sitemaps", {});
    expect(result.data.sitemaps?.[0]).toMatchObject({
      errors: 0,
      warnings: null,
      lastDownloaded: null,
      contents: [{ type: "web", submitted: 123, indexed: null }],
    });
    expect(result.pagination.sortBy).toBe("key");
    expect(result.warnings).toContain(
      "GOOGLE_SITEMAP_INDEXED_COUNT_DEPRECATED",
    );
  });
  it("normalizes single-URL inspection and distinguishes last crawl from live state", async () => {
    vi.mocked(readSeoIndexing).mockResolvedValue({
      websiteId,
      propertyId,
      provider: "google-search-console",
      fetchedAt: "2026-11-29T10:00:00Z",
      cached: true,
      authorizationFingerprint: "synthetic-credential-binding",
      inspection: {
        indexStatusResult: {
          verdict: "PASS",
          lastCrawlTime: "2026-11-20T11:00:00Z",
        },
      },
    });
    const result = await readSeoReport(scope, "indexing", {
      page: "https://familyplan.example.invalid/",
    });
    expect(result.data.inspection).toMatchObject({
      verdict: "PASS",
      indexingState: null,
      sitemap: [],
    });
    expect(result.freshness.dataThrough).toBe("2026-11-20T11:00:00.000Z");
    expect(result.warnings).toContain(
      "NOT_A_LIVE_URL_TEST_OR_SITEWIDE_INDEXING_OVERVIEW",
    );
  });
  it("labels optional Matomo data and unsupported source filters", async () => {
    vi.mocked(getSeoMatomoSummary).mockResolvedValue({
      source: "matomo",
      available: true,
      metrics: {
        organicVisitors: null,
        pageViews: 10,
        sessions: 5,
        conversions: null,
        averageVisitDuration: null,
        bounceRate: null,
      },
      groups: [],
      landingPages: [],
      dataThrough: null,
      lastSyncedAt: null,
      warnings: ["ALL_TRAFFIC_NOT_ORGANIC"],
    });
    const result = await readSeoReport(scope, "overview", {
      ...dates,
      country: "deu",
      includeMatomo: true,
      comparePrevious: true,
    });
    expect(result.data.matomo?.metrics.organicVisitors).toBeNull();
    expect(result.data.matomoComparison).toBeDefined();
    expect(getSeoMatomoSummary).toHaveBeenCalledTimes(2);
    expect(result.warnings).toContain("MATOMO_SEARCH_FILTERS_NOT_APPLIED");
  });
});

describe("SEO bounded sort and cursors", () => {
  const rows = [3, 1, 2].map((clicks) => ({
    ...measure,
    clicks,
    keys: [`query-${clicks}`],
    comparison: null,
    change: null,
    signals: [],
  }));
  it("provides stable ascending/descending pages and rejects altered filters and changed datasets", () => {
    const input = seoReportInput.parse({ limit: 1, sortOrder: "asc" });
    const first = paginateSeoRows(rows, input, {
      projectId: scope.projectId,
      filter: "deu",
    });
    expect(first.rows[0]?.clicks).toBe(1);
    const second = paginateSeoRows(
      rows,
      { ...input, cursor: first.pagination.nextCursor! },
      { projectId: scope.projectId, filter: "deu" },
    );
    expect(second.rows[0]?.clicks).toBe(2);
    expect(() =>
      paginateSeoRows(
        rows,
        { ...input, cursor: first.pagination.nextCursor! },
        { projectId: "other" },
      ),
    ).toThrow("SEO_CURSOR_INVALID_OR_EXPIRED");
    expect(() =>
      paginateSeoRows(
        rows.slice(1),
        { ...input, cursor: first.pagination.nextCursor! },
        { projectId: scope.projectId, filter: "deu" },
      ),
    ).toThrow("SEO_CURSOR_INVALID_OR_EXPIRED");
    expect(
      paginateSeoRows(rows, seoReportInput.parse({}), {}).rows[0]?.clicks,
    ).toBe(3);
  });
  it("supports smaller model-facing pages while keeping exact rows and continuation", () => {
    const input = seoReportInput.parse({ limit: 3, sortOrder: "asc" });
    const first = paginateSeoRows(rows, input, {}, () => 2048, 3200);
    expect(first.rows).toEqual([rows[1]]);
    const second = paginateSeoRows(rows, { ...input, cursor: first.pagination.nextCursor! }, {}, () => 2048, 3200);
    expect(second.rows).toEqual([rows[2]]);
    expect(second.pagination.retrievedRows).toBe(3);
  });
  it("limits serialized row data and advances cursor by actual returned count", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      ...rows[0]!,
      keys: [`${i}`],
    }));
    const result = paginateSeoRows(
      many,
      seoReportInput.parse({}),
      {},
      () => 8192,
    );
    expect(result.rows).toHaveLength(4);
    expect(result.pagination.hasMore).toBe(true);
    expect(
      JSON.parse(
        Buffer.from(result.pagination.nextCursor!, "base64url").toString(),
      ).o,
    ).toBe(4);
  });
});
