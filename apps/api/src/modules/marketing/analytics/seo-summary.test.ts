import { describe, expect, it } from "vitest";
import {
  summarizeImportedMatomo,
  summarizeOrganicMatomo,
} from "./seo-summary.ts";
const period = { startDate: "2026-10-01", endDate: "2026-10-02" };
function row(
  date: string,
  reportMethod = "VisitsSummary.get",
  patch: Record<string, unknown> = {},
) {
  return {
    id: date + reportMethod,
    version: 1,
    updatedAt: new Date("2026-10-04T00:00:00Z"),
    data: {
      source: "matomo",
      synthetic: false,
      connectorId: "one",
      siteId: 1,
      accountId: reportMethod,
      reportMethod,
      reportFamily: reportMethod,
      timezone: "UTC",
      currency: "EUR",
      date,
      periodStart: date + "T00:00:00Z",
      periodEnd: new Date(Date.parse(date) + 86400000).toISOString(),
      campaign: "site:all",
      sessions: 10,
      pageviews: 20,
      conversions: 2,
      complete: true,
      ...patch,
    },
  };
}
describe("optional Matomo SEO summary", () => {
  it("keeps missing data unavailable and never equates sessions with organic visitors", () => {
    const empty = summarizeImportedMatomo([], period);
    expect(empty.available).toBe(false);
    expect(empty.metrics.sessions).toBeNull();
    const full = summarizeImportedMatomo(
      [row("2026-10-01"), row("2026-10-02")],
      period,
    );
    expect(full.metrics.sessions).toBe(20);
    expect(full.metrics.organicVisitors).toBeNull();
    expect(full.metrics.bounceRate).toBeNull();
    expect(full.metrics.conversions).toBeNull();
    expect(full.warnings).toContain("MATOMO_ALL_TRAFFIC_NOT_ORGANIC");
  });
  it("keeps distinct report denominators and sources separate", () => {
    const rows = ["2026-10-01", "2026-10-02"].flatMap((date) => [
      row(date),
      row(date, "Actions.get"),
      row(date, "Goals.get"),
      row(date, "SearchEngineKeywordsPerformance.getKeywordsGoogleWeb", {
        clicks: 99,
      }),
      row(date, "VisitsSummary.get", { source: "postiz", sessions: 900 }),
    ]);
    const result = summarizeImportedMatomo(rows, period);
    expect(result.metrics).toMatchObject({
      sessions: 20,
      pageViews: 40,
      conversions: 4,
    });
    expect(result.groups).toHaveLength(3);
  });
  it("does not present missing days or overlapping snapshots as a complete total", () => {
    const partial = summarizeImportedMatomo([row("2026-10-01")], period);
    expect(partial.metrics.sessions).toBeNull();
    expect(partial.groups[0]?.complete).toBe(false);
    const duplicate = summarizeImportedMatomo(
      [row("2026-10-01"), row("2026-10-01"), row("2026-10-02")],
      period,
    );
    expect(duplicate.metrics.sessions).toBeNull();
  });
  it("does not combine multiple sites or synthetic rows", () => {
    const rows = ["2026-10-01", "2026-10-02"].flatMap((date) => [
      row(date),
      row(date, "VisitsSummary.get", {
        connectorId: "two",
        siteId: 2,
        accountId: "two",
        sessions: 30,
      }),
      row(date, "Actions.get", { synthetic: true }),
    ]);
    const result = summarizeImportedMatomo(rows, period);
    expect(result.metrics.sessions).toBeNull();
    expect(result.groups).toHaveLength(2);
    expect(result.warnings).toContain("MATOMO_MULTIPLE_SITES_OR_TIMEZONES");
  });
});

describe("mapped organic Matomo SEO summary", () => {
  const dates = [period.startDate, period.endDate];
  const organic = {
    segment: "organic_search",
    bounceCount: 4,
    visitDurationSeconds: 300,
    uniqueVisitors: 7,
    convertedSessions: 2,
  };
  const streams = dates.flatMap((date) => [
    row(
      date,
      "VisitsSummary.get",
      date === period.startDate
        ? organic
        : {
            ...organic,
            sessions: 30,
            bounceCount: 3,
            visitDurationSeconds: 330,
          },
    ),
    row(date, "Actions.get", organic),
    row(date, "Goals.get", organic),
    row(date, "Actions.getEntryPageUrls", {
      ...organic,
      campaign: "https://site.example.invalid/hello",
      entryVisits: 5,
    }),
  ]);
  it("weights duration and bounce by visits and keeps daily visitor counts separate", () => {
    const result = summarizeOrganicMatomo(
      [
        ...streams,
        row(period.startDate, "VisitsSummary.get", { sessions: 900 }),
      ],
      period,
    );
    expect(result.metrics).toMatchObject({
      organicVisits: 40,
      organicVisitors: null,
      pageViews: 40,
      conversions: 4,
      averageVisitDuration: 15.75,
      bounceRate: 0.175,
      organicConversionRate: 0.1,
    });
    expect(result.landingPages).toEqual([
      { page: "https://site.example.invalid/hello", sessions: 10 },
    ]);
    const daily = summarizeOrganicMatomo(streams.slice(0, 4), {
      startDate: period.startDate,
      endDate: period.startDate,
    });
    expect(daily.metrics.organicVisitors).toBe(7);
  });
  it("reports missing days and overlapping denominators explicitly", () => {
    const result = summarizeOrganicMatomo(streams.slice(0, 4), period);
    expect(result.metrics.organicVisits).toBeNull();
    expect(result.warnings).toContain(
      "MATOMO_ORGANIC_IMPORT_PARTIAL_OR_MISSING",
    );
    const duplicate = summarizeOrganicMatomo([...streams, streams[0]!], period);
    expect(duplicate.metrics.organicVisits).toBeNull();
  });
});

it("does not add other goals, missing visits, or ingestion rows from different sites", () => {
  const source = { segment: "organic_search" };
  const known = summarizeOrganicMatomo(
    ["2026-10-01", "2026-10-02"].flatMap((date) => [
      row(date, "VisitsSummary.get", { ...source, convertedSessions: 3 }),
      row(date, "Actions.get", source),
      row(date, "Goals.get", {
        ...source,
        conversions: 7,
        convertedSessions: null,
      }),
      row(date, "Goals.get", {
        ...source,
        accountId: "fixture:goal:12:segment:organic_search",
        conversions: 4,
        convertedSessions: 2,
      }),
    ]),
    period,
  );
  expect(known).toMatchObject({
    state: "complete",
    metrics: { organicVisits: 20, conversions: 14, organicConversionRate: 0.3 },
  });
  const mixed = summarizeOrganicMatomo(
    [
      row(period.startDate, "VisitsSummary.get", source),
      row(period.endDate, "VisitsSummary.get", { ...source, siteId: 20 }),
    ],
    period,
  );
  expect(mixed).toMatchObject({
    state: "partial",
    metrics: { organicVisits: null },
  });
  expect(mixed.warnings).toContain("MATOMO_MULTIPLE_SITES_OR_TIMEZONES");
  const missing = summarizeOrganicMatomo(
    [row(period.startDate, "VisitsSummary.get", { ...source, sessions: null })],
    period,
  );
  expect(missing.coverage).toEqual({
    importedDays: 0,
    expectedDays: 2,
    missingDays: ["2026-10-01", "2026-10-02"],
  });
});
