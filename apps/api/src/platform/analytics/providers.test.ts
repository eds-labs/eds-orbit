import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  websiteAnalyticsBinding,
  websiteAnalyticsQuery,
  analyticsBusinessEvent,
} from "./providers.ts";
import { summarizeWebsiteMatomo } from "../../modules/marketing/analytics/website-provider.ts";
import { campaignPerformance } from "../../modules/ads/website-analytics.ts";
import type { WebsiteAnalyticsResult } from "./providers.ts";
describe("provider-discriminated measured website facts", () => {
  const id = randomUUID();
  it("never accepts invented native connections or unbounded/malformed request authority", () => {
    expect(
      websiteAnalyticsBinding.parse({ provider: "native", siteId: id }),
    ).toEqual({ provider: "native", siteId: id });
    expect(
      websiteAnalyticsBinding.parse({
        provider: "native",
        siteId: id.toUpperCase(),
      }).siteId,
    ).toBe(id);
    for (const value of [
      { provider: "native", siteId: id, connectionId: randomUUID() },
      { provider: "matomo", siteId: id, connectionId: randomUUID() },
      { provider: "matomo", siteId: "17" },
    ])
      expect(websiteAnalyticsBinding.safeParse(value).success).toBe(false);
    const valid = {
      provider: "native",
      siteId: id,
      startDate: "2026-01-01",
      endDate: "2026-01-31",
    };
    for (const patch of [
      { workspaceId: id },
      { page: "https://site.test/?token=private" },
      { endDate: "2027-01-02" },
      { campaign: "x\n" },
    ])
      expect(
        websiteAnalyticsQuery.safeParse({ ...valid, ...patch }).success,
      ).toBe(false);
    expect(
      analyticsBusinessEvent.safeParse({
        eventId: id,
        goalId: id,
        goalRevision: 1,
        type: "payment_completed",
        occurredAt: "2026-01-01T00:00:00Z",
        amountMinor: 10,
      }).success,
    ).toBe(false);
  });
  it("keeps explicit attribution selectors tied to native provider and stable ID", () => {
    const query = {
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      campaignId: id,
      attributionModel: "first_touch",
      attributionDimension: "campaign",
    };
    expect(
      websiteAnalyticsQuery.parse({ ...query, provider: "native", siteId: id }),
    ).toMatchObject(query);
    expect(
      websiteAnalyticsQuery.safeParse({
        ...query,
        provider: "native",
        siteId: id,
        campaign: "legacy-name",
      }).success,
    ).toBe(false);
    expect(
      websiteAnalyticsQuery.safeParse({
        ...query,
        provider: "native",
        siteId: id,
        conversionDefinition: "orbit-conversions-v2",
        goalId: id,
      }).success,
    ).toBe(false);
    expect(
      websiteAnalyticsQuery.safeParse({
        ...query,
        provider: "matomo",
        siteId: "2",
        connectionId: id,
      }).success,
    ).toBe(false);
  });
  it("does not sum daily unique visitors or mix Matomo report denominators", () => {
    const base = {
      reportMethod: "Referrers.getCampaigns",
      campaign: "newsletter",
      timezone: "UTC",
      sessions: 3,
      pageviews: 5,
      uniqueVisitors: 2,
      conversions: 1,
      convertedSessions: 1,
      goalsConfigured: true,
      complete: true,
    };
    const result = summarizeWebsiteMatomo(
      [
        { ...base, date: "2026-01-01" },
        { ...base, date: "2026-01-02" },
        {
          ...base,
          date: "2026-01-02",
          reportMethod: "VisitsSummary.get",
          sessions: 999,
        },
      ],
      {
        startDate: "2026-01-01",
        endDate: "2026-01-02",
        campaign: "newsletter",
      },
    );
    expect(result.metrics).toMatchObject({
      sessions: 6,
      visitors: null,
      conversions: 2,
      revenue: null,
    });
    expect(
      summarizeWebsiteMatomo(
        [
          { ...base, date: "2026-01-01" },
          { ...base, date: "2026-01-01", timezone: "Europe/Berlin" },
        ],
        {
          startDate: "2026-01-01",
          endDate: "2026-01-01",
          campaign: "newsletter",
        },
      ).metrics.sessions,
    ).toBeNull();
    expect(
      summarizeWebsiteMatomo(
        [
          {
            ...base,
            date: "2026-01-01",
            reportMethod: "Actions.getPageUrls",
            campaign: "https://site.test/a",
          },
          {
            ...base,
            date: "2026-01-01",
            reportMethod: "Actions.getPageUrls",
            campaign: "https://site.test/b",
          },
        ],
        { startDate: "2026-01-01", endDate: "2026-01-01", dimension: "page" },
      ).metrics.sessions,
    ).toBeNull();
    expect(
      summarizeWebsiteMatomo([], {
        startDate: "2026-01-01",
        endDate: "2026-01-01",
      }).metrics.pageviews,
    ).toBeNull();
  });
  it("only joins exact measured campaign/tenant/period/timezone/currency facts for CPA/ROAS", () => {
    const scope = { workspaceId: randomUUID(), projectId: randomUUID() };
    const report: WebsiteAnalyticsResult = {
      binding: { provider: "native", siteId: id },
      source: "orbit-native",
      metricDefinition: "orbit-native-v1",
      period: {
        startDate: "2026-01-01",
        endDate: "2026-01-01",
        timezone: "UTC",
      },
      dataThrough: null,
      quality: { status: "observed", reasons: [], missingDays: [] },
      metrics: {
        pageviews: 4,
        sessions: 2,
        visitors: 2,
        conversions: 2,
        convertedSessions: 1,
        revenue: [{ currency: "EUR", revenueMicros: 8_000_000 }],
      },
      rows: [],
    };
    const cost = {
      ...scope,
      campaign: "spring",
      startDate: "2026-01-01",
      endDate: "2026-01-01",
      timezone: "UTC",
      currency: "EUR",
      costMicros: 2_000_000,
      clicks: 4,
      complete: true,
      source: "verified-provider",
      dataThrough: "2026-01-02T00:00:00Z",
    };
    expect(campaignPerformance(report, scope, "spring", cost)).toMatchObject({
      cpcMicros: 500000,
      cpaMicros: 1000000,
      roas: 4,
    });
    for (const patch of [
      { projectId: randomUUID() },
      { campaign: "other" },
      { endDate: "2026-01-02" },
      { timezone: "Europe/Berlin" },
      { complete: false },
    ])
      expect(
        campaignPerformance(report, scope, "spring", { ...cost, ...patch })
          .roas,
      ).toBeNull();
    expect(
      campaignPerformance(report, scope, "spring", { ...cost, currency: "USD" })
        .roas,
    ).toBeNull();
    for (const clicks of [NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(
        campaignPerformance(report, scope, "spring", { ...cost, clicks })
          .cpcMicros,
      ).toBeNull();
    for (const revenueMicros of [NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(
        campaignPerformance(
          {
            ...report,
            metrics: {
              ...report.metrics,
              revenue: [{ currency: "EUR", revenueMicros }],
            },
          },
          scope,
          "spring",
          cost,
        ).roas,
      ).toBeNull();
    expect(
      campaignPerformance(report, scope, "spring", null).reasons,
    ).toContain("COST_DATA_UNAVAILABLE");
    expect(
      campaignPerformance(
        { ...report, quality: { ...report.quality, status: "partial" } },
        scope,
        "spring",
        cost,
      ).cpaMicros,
    ).toBeNull();
    const confirmed: WebsiteAnalyticsResult = {
      ...report,
      conversionDefinition: "orbit-conversions-v2",
      conversionSelection: {
        goalId: id,
        classification: "macro",
        kind: "payment_completed",
        attributionComplete: true,
      },
    };
    expect(campaignPerformance(confirmed, scope, "spring", cost)).toMatchObject(
      {
        cpaMicros: 1_000_000,
        roas: 4,
      },
    );
    for (const selection of [
      { goalId: id, classification: "micro", attributionComplete: true },
      { ...confirmed.conversionSelection, attributionComplete: false },
    ] as NonNullable<WebsiteAnalyticsResult["conversionSelection"]>[]) {
      expect(
        campaignPerformance(
          { ...confirmed, conversionSelection: selection },
          scope,
          "spring",
          cost,
        ),
      ).toMatchObject({ cpaMicros: null, roas: null });
    }
  });
});
