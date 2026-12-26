import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  defaultPeriod,
  metricNumber,
  reportPath,
  validReportRange,
  type AnalyticsReport,
} from "./report-api";
import { MetricsTable, Quality } from "./report-ui";
import { analyticsWeb } from "./manifest";
const metrics = {
  pageviews: 0,
  events: 0,
  sessions: null,
  visitors: null,
  identifiedSessions: 0,
  identifiedVisitors: 0,
  averageDurationSeconds: null,
  bounceRate: null,
  conversions: null,
};
const report: AnalyticsReport = {
  site: { id: "site", name: "Site", timezone: "UTC" },
  period: { startDate: "2026-01-01", endDate: "2026-01-02" },
  metrics,
  rows: [],
  totalRows: 0,
  source: "orbit-native",
  metricDefinition: "orbit-native-v1",
  dataThrough: null,
  quality: {
    status: "partial",
    reasons: ["VISITOR_IDENTIFIERS_INCOMPLETE"],
    missingDays: ["2026-01-01"],
    coverage: {
      totalEvents: 2,
      sessionIdentifiedEvents: 0,
      visitorIdentifiedEvents: 0,
    },
  },
};
describe("native analytics report presentation", () => {
  it("validates inclusive calendar ranges and defaults to complete days in the site timezone", () => {
    expect(validReportRange("2026-02-30", "2026-03-01")).toBe(false);
    expect(validReportRange("2026-01-02", "2026-01-01")).toBe(false);
    expect(validReportRange("2024-01-01", "2024-12-31")).toBe(true);
    expect(validReportRange("2024-01-01", "2025-01-01")).toBe(false);
    expect(
      defaultPeriod("America/Los_Angeles", 7, new Date("2026-12-16T01:00:00Z")),
    ).toEqual({ startDate: "2026-12-08", endDate: "2026-12-14" });
  });
  it("keeps measured zero distinct from unavailable metrics and formats bounce fractions", () => {
    expect(metricNumber(0, "visitors", "en")).toBe("0");
    expect(metricNumber(null, "visitors", "en")).toBe("—");
    expect(metricNumber(0.25, "bounceRate", "en")).toBe("25%");
    const html = renderToStaticMarkup(
      <MetricsTable
        report={{
          ...report,
          comparison: {
            startDate: "2025-01-01",
            endDate: "2025-01-02",
            metrics,
          },
        }}
        locale="en"
      />,
    );
    expect(html).toContain("Not measurable");
    expect(html).toContain("Absolute change");
    expect(html).toContain(">0</td>");
  });
  it("labels observation coverage without falsely asserting complete capture", () => {
    const html = renderToStaticMarkup(<Quality report={report} locale="en" />);
    expect(html).toContain("Observed data does not prove complete capture");
    expect(html).toContain("Some events lack visitor identifiers");
    expect(html).toContain("Last observed event");
  });
  it("encodes exact filters and site scope before pagination", () => {
    const url = reportPath(
      "project/id",
      {
        siteId: "site/id",
        startDate: "2026-01-01",
        endDate: "2026-01-02",
        compare: "year",
        filter: "https://example.test/a?x=1",
      },
      "page",
      50,
    );
    expect(url).toContain(
      "/projects/project%2Fid/analytics/sites/site%2Fid/report?",
    );
    expect(
      new URL(url, "https://example.test").searchParams.get("filterPage"),
    ).toBe("https://example.test/a?x=1");
    expect(url).toContain("offset=50");
    for (const [dimension, key] of [
      ["country", "filterCountry"],
      ["region", "filterRegion"],
      ["searchEngine", "filterSearchEngine"],
      ["social", "filterSocial"],
    ] as const) {
      const path = reportPath(
        "project",
        {
          siteId: "site",
          startDate: "2026-01-01",
          endDate: "2026-01-02",
          compare: "none",
          filter: "exact",
        },
        dimension,
      );
      expect(new URL(path, "https://example.test").searchParams.get(key)).toBe(
        "exact",
      );
    }
  });
  it("provides distinct native report routes while retaining administration", () => {
    const keys = analyticsWeb.views.map((view) => view.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of [
      "dashboard",
      "realtime",
      "visitors",
      "countries",
      "devices",
      "pages",
      "entries",
      "exits",
      "events",
      "sources",
      "search",
      "referrers",
      "social",
      "campaigns",
      "conversions",
      "reports",
      "sites",
      "tracking",
      "privacy",
      "retention",
      "data-quality",
      "provider-comparison",
    ])
      expect(keys).toContain(`analytics-${key}`);
    expect(keys).not.toContain("analytics");
    expect(analyticsWeb.homeWidgets).toHaveLength(11);
  });
});
