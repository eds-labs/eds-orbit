import { describe, expect, it } from "vitest";
import {
  attributedCampaignPerformance,
  verifiedCampaignCosts,
} from "../src/modules/analytics/campaign-costs.ts";
import type { AnalyticsSiteAttributionReport } from "../../../packages/module-contracts/src/analytics-attribution.ts";

describe("verified campaign costs", () => {
  const mapping = {
    source: "paid-search",
    accountId: "account-a",
    externalCampaignId: "campaign-a",
    currency: "EUR",
    timezone: "Europe/Berlin",
  };
  const now = new Date("2026-03-30T12:00:00Z");
  const period = {
    startDate: "2026-03-28",
    endDate: "2026-03-29",
    timezone: mapping.timezone,
  };
  const row = (date: string, values: Record<string, unknown> = {}) => ({
    updatedAt: now,
    data: {
      source: mapping.source,
      accountId: mapping.accountId,
      campaignId: mapping.externalCampaignId,
      currency: mapping.currency,
      timezone: mapping.timezone,
      synthetic: false,
      dateInterpretation: "source-local-calendar-day",
      importProvenance: "csv_import",
      costUnit: "major-two-decimal-to-micros-v1",
      date,
      spendMinor: "2100",
      costMicros: 21_000_000,
      clicks: 4,
      ...values,
    },
  });
  const a = row(period.startDate);
  const b = (overrides = {}) => row(period.endDate, overrides);

  it("sums complete currency-matched costs on source calendar days across a DST transition", () => {
    expect(verifiedCampaignCosts([a, b()], mapping, period, now)).toMatchObject(
      {
        costMicros: 42_000_000,
        clicks: 8,
        currency: "EUR",
        dataThrough: now.toISOString(),
      },
    );
    expect(
      verifiedCampaignCosts([a, b({ clicks: null })], mapping, period, now)
        ?.clicks,
    ).toBeNull();
  });

  it("requires complete, immutable, proven facts in a supported currency", () => {
    for (const incomplete of [
      [a],
      [a, a],
      [a, b({ currency: "USD" })],
      [a, b({ accountId: "account-b" })],
      [a, b({ importProvenance: undefined })],
      [a, b({ costMicros: 2100 })],
      [a, b({ correctedBy: "editor" })],
    ]) {
      expect(
        verifiedCampaignCosts(incomplete, mapping, period, now),
      ).toBeNull();
    }
    expect(
      verifiedCampaignCosts(
        [a, b()],
        { ...mapping, source: "csv" },
        period,
        now,
      ),
    ).toBeNull();
    expect(
      verifiedCampaignCosts(
        [a, b()],
        { ...mapping, currency: "JPY" },
        period,
        now,
      ),
    ).toBeNull();
    expect(
      verifiedCampaignCosts(
        [a, b()],
        mapping,
        period,
        new Date("2026-03-29T12:00:00Z"),
      ),
    ).toBeNull();
  });
});

it("computes ratios only with aligned, mature cohort and exact paid revenue", () => {
  const campaignId = "fe274432-36a0-4af4-843c-3fc6a688bb67";
  const report: AnalyticsSiteAttributionReport = {
    site: {
      id: "578a82ad-197b-4aeb-b17b-0eb064172605",
      name: "Synthetic",
      timezone: "UTC",
    },
    source: "orbit-native",
    metricDefinition: "orbit-attribution-v1",
    model: "last_non_direct",
    dimension: "campaign",
    campaignId,
    macroGoalId: "a11b57f9-55c0-4da9-b88f-cacac0bcdc6b",
    page: null,
    sourceFilter: null,
    lookbackDays: 30,
    period: {
      startDate: "2026-03-01",
      endDate: "2026-03-01",
      start: "2026-03-01T00:00:00Z",
      end: "2026-03-02T00:00:00Z",
      timezone: "UTC",
    },
    dataThrough: "2026-03-02T00:00:00Z",
    quality: {
      status: "observed",
      reasons: [],
      observedEvents: 8,
      historicalBrowserEvents: 0,
      unknownAcquisitionEvents: 0,
      unknownIdentityEvents: 0,
      ambiguousIdentityEvents: 0,
      unknownCampaignEntries: 0,
      invalidCampaignEntries: 0,
      unknownGeographyEvents: null,
      samePeriodConfirmedAcquisition: true,
      paidRevenueComplete: true,
      lateArrivalWindowOpen: false,
      macroGoalConfigured: true,
      unattributedConfirmedOutcomes: 0,
      pendingEvents: 0,
      quarantinedEvents: 0,
      pendingMaterializations: 0,
    },
    rows: [
      {
        key: campaignId,
        label: "spring",
        campaignId,
        channel: "paid_search",
        platform: null,
        visitors: 4,
        sessions: 5,
        pageviews: 8,
        events: 0,
        microConversions: 4,
        macroConversions: 2,
        macroEligibleSessions: 5,
        macroConvertedSessions: 2,
        macroConversionRate: 0.4,
        grossPaidByCurrency: [
          { currency: "EUR", amountMinor: "8000", minorUnitExponent: 2 },
        ],
      },
    ],
    totalRows: 1,
  };
  const costs = {
    workspaceId: "synthetic",
    projectId: "synthetic",
    campaign: campaignId,
    ...report.period,
    currency: "EUR",
    costMicros: 40_000_000,
    clicks: 20,
    complete: true,
    source: "merchant-export",
    dataThrough: "2026-03-02T00:00:00Z",
  };
  const mature = new Date("2026-06-01T00:00:00Z");
  expect(attributedCampaignPerformance(report, costs, mature)).toMatchObject({
    cpcMicros: 2_000_000,
    cpaMicros: 20_000_000,
    roas: 2,
  });
  expect(
    attributedCampaignPerformance(report, { ...costs, currency: "USD" }, mature)
      .roas,
  ).toBeNull();
  expect(
    attributedCampaignPerformance(
      { ...report, macroGoalId: null },
      costs,
      mature,
    ).cpaMicros,
  ).toBeNull();
  expect(
    attributedCampaignPerformance(
      report,
      costs,
      new Date("2026-03-04T00:00:00Z"),
    ),
  ).toMatchObject({
    cpaMicros: null,
    roas: null,
  });
  expect(
    attributedCampaignPerformance(
      {
        ...report,
        quality: { ...report.quality, paidRevenueComplete: false },
      },
      costs,
      mature,
    ),
  ).toMatchObject({
    cpaMicros: 20_000_000,
    roas: null,
  });
  expect(
    attributedCampaignPerformance(
      {
        ...report,
        quality: { ...report.quality, samePeriodConfirmedAcquisition: false },
      },
      costs,
      mature,
    ),
  ).toMatchObject({ cpaMicros: null, roas: null });
});
