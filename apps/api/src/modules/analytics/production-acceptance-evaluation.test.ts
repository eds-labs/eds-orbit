import { describe, expect, it } from "vitest";
import type { AnalyticsDataQuality } from "../../../../../packages/analytics-store/src/data-quality.ts";
import type {
  MatomoSegment,
  ProviderComparisonRow,
  ProviderComparisonV2,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import { evaluateProductionAcceptance } from "./production-acceptance-evaluation.ts";

const timezone = "Europe/Berlin";
const startDate = "2026-03-22";
const endDate = "2026-04-04";
const start = "2026-03-21T23:00:00.000Z";
const end = "2026-04-04T22:00:00.000Z";
const fetchedAt = "2026-04-05T07:00:00.000Z";
const dates = Array.from({ length: 14 }, (_, day) =>
  new Date(Date.UTC(2026, 2, 22 + day)).toISOString().slice(0, 10),
);

function metric(
  key: "sessions" | "pageviews",
  native: number,
  matomo: number,
): ProviderComparisonRow {
  return {
    key,
    label: key,
    dimension: "metric",
    unit: "count",
    native,
    matomo,
    status: key === "sessions" ? "non_comparable" : "comparable",
    reasons: key === "sessions" ? ["SESSION_DEFINITIONS_UNVERIFIED"] : [],
    delta: null,
  };
}

function comparison(segment: MatomoSegment): ProviderComparisonV2 {
  return {
    source: "orbit-native-vs-matomo",
    metricDefinition: "orbit-provider-comparison-v2",
    site: { id: "site", name: "FamilyPlan", timezone },
    segment,
    period: {
      startDate,
      endDate,
      nativeStart: start,
      nativeEnd: end,
      matomoStart: start,
      matomoEnd: end,
      nativeTimezone: timezone,
      matomoTimezone: timezone,
    },
    native: {
      metricDefinition: "orbit-native-v2",
      dataThrough: "2026-04-04T13:00:00.000Z",
      quality: {
        status: "observed",
        reasons: ["OBSERVATION_COVERAGE_UNKNOWN"],
        missingDays: [],
      },
    },
    matomo: {
      dataset: {
        kind: "marketing",
        id: "connector",
        connectionId: "connector",
        externalSiteId: "2",
        label: "FamilyPlan",
        timezone,
        metricDefinition: "matomo-marketing-reports-v1",
      },
      dataThrough: fetchedAt,
      lastCheckedAt: fetchedAt,
      quality: {
        status: "observed",
        reasons: ["STORED_MATOMO_FACTS_ONLY", "CONSENT_RULES_NOT_VERIFIED"],
        missingDays: [],
      },
    },
    rows: [metric("sessions", 95, 100), metric("pageviews", 105, 100)],
    timeSeries: dates.map((date, index) => ({
      date,
      // Cross-midnight sessions can appear on both daily rows.
      sessions: metric("sessions", 8, index < 2 ? 8 : 7),
      pageviews: metric("pageviews", index < 7 ? 8 : 7, index < 2 ? 8 : 7),
    })),
  };
}

function fixture() {
  const quality: AnalyticsDataQuality = {
    source: "orbit-native",
    metricDefinition: "orbit-native-v2",
    qualityDefinition: "orbit-data-quality-v1",
    period: { startDate, endDate, start, end, timezone },
    dataThrough: "2026-04-04T13:00:00.000Z",
    quality: {
      status: "observed",
      reasons: ["OBSERVATION_COVERAGE_UNKNOWN"],
      missingDays: [],
    },
    days: dates.map((date) => {
      const expectedMinutes = date === "2026-03-29" ? 1380 : 1440;
      return {
        date,
        status: "observed",
        reasons: [],
        observedEvents: 8,
        acceptedEvents: 8,
        duplicateEvents: 0,
        rejectedRequests: 0,
        processedEvents: 8,
        quarantinedEvents: 0,
        retryAttempts: 0,
        unmappedBusinessConversions: 0,
        pendingEvents: 0,
        periodQuarantinedEvents: 0,
        derivedPending: 0,
        missingSessionIdentity: 0,
        missingVisitorIdentity: 0,
        collectorMinutesChecked: expectedMinutes,
        workerMinutesChecked: expectedMinutes,
        expectedMinutes,
      };
    }),
    queue: {
      pending: 0,
      quarantined: 0,
      derivedPending: 0,
      oldestPendingAgeSeconds: null,
      derivedOldestAgeSeconds: null,
    },
    collector: { state: "healthy", checkedAt: fetchedAt },
    worker: { state: "healthy", checkedAt: fetchedAt },
    watermarks: { occurredAt: null, receivedAt: null, processedAt: null },
    diagnostics: {
      missingSessionIdentity: 0,
      missingVisitorIdentity: 0,
      unattributedBusinessConversions: 0,
    },
  };
  return {
    comparisons: [comparison("all"), comparison("organic_search")],
    quality,
    sessionScopeVerified: true,
    replayWindowClosed: true,
    confirmedOutcomesVerified: true,
  };
}

describe("AP05 evidence", () => {
  it("uses whole-window session totals with an inclusive five-percent boundary and a short DST day", () => {
    const input = fixture();
    const result = evaluateProductionAcceptance(input);
    expect(result.ready).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.metrics).toHaveLength(4);
    expect(result.metrics[0]).toMatchObject({
      key: "sessions",
      native: 95,
      matomo: 100,
      delta: { absolute: -5, relative: -0.05 },
    });
    expect(result.metrics[3]?.delta).toEqual({
      absolute: 5,
      relative: 0.05,
    });
  });

  it("requires the minimum count and checks an unrounded delta separately for every segment and metric", () => {
    const input = fixture();
    input.comparisons[0]!.rows[1] = metric("pageviews", 99, 99);
    input.comparisons[1]!.rows[0] = metric("sessions", 21_002, 20_001);
    const result = evaluateProductionAcceptance(input);
    expect(result.ready).toBe(false);
    expect(result.blockers).toEqual([
      "all:pageviews:AP05_MATOMO_SAMPLE_TOO_SMALL",
      "organic_search:sessions:AP05_DIFFERENCE_OVER_FIVE_PERCENT",
    ]);
    expect(result.metrics[2]?.delta?.relative).toBe(1001 / 20_001);
  });

  it("requires reviewed AP05 website evidence when the exact saved dataset has no existing link", () => {
    const input = fixture();
    for (const comparison of input.comparisons) {
      for (const row of [
        ...comparison.rows,
        ...comparison.timeSeries.flatMap((day) => [
          day.sessions,
          day.pageviews,
        ]),
      ]) {
        row.reasons.push("MATOMO_SITE_LINK_UNVERIFIED");
        row.status = "non_comparable";
      }
    }
    expect(evaluateProductionAcceptance(input).ready).toBe(false);
    expect(
      evaluateProductionAcceptance({ ...input, siteLinkVerified: true }).ready,
    ).toBe(true);
    input.comparisons[1]!.matomo.dataset.externalSiteId = "999";
    expect(
      evaluateProductionAcceptance({ ...input, siteLinkVerified: true }).ready,
    ).toBe(false);
  });

  it("retains a measured zero denominator and a missing measurement as different states", () => {
    const input = fixture();
    input.comparisons[0]!.rows[1] = metric("pageviews", 0, 0);
    input.comparisons[1]!.timeSeries[0]!.pageviews.matomo = null;
    const result = evaluateProductionAcceptance(input);
    expect(result.metrics[1]).toMatchObject({
      matomo: 0,
      delta: null,
      reasons: ["AP05_MATOMO_SAMPLE_TOO_SMALL"],
    });
    expect(result.metrics[3]).toMatchObject({
      delta: null,
      reasons: ["AP05_METRIC_EVIDENCE_INCOMPLETE"],
    });
  });

  it("allows a monitored zero day and blocks incomplete coverage after equipment or queue failures", () => {
    const input = fixture();
    Object.assign(input.quality.days[0]!, {
      observedEvents: 0,
      acceptedEvents: 0,
      processedEvents: 0,
      status: "observed_zero",
      reasons: ["ZERO_ACCEPTED_EVENTS_DURING_MONITORED_WINDOW"],
    });
    for (const report of input.comparisons) {
      report.native.quality.missingDays = [startDate];
      report.timeSeries[0]!.sessions.native = 0;
      report.timeSeries[0]!.pageviews.native = 0;
    }
    expect(evaluateProductionAcceptance(input).ready).toBe(true);
    input.quality.days[0]!.duplicateEvents = 1;
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_NATIVE_COVERAGE_UNVERIFIED",
    );
    input.quality.days[0]!.duplicateEvents = 0;
    input.quality.days[1]!.periodQuarantinedEvents = 1;
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_NATIVE_COVERAGE_UNVERIFIED",
    );
    input.quality.days[1]!.periodQuarantinedEvents = 0;
    input.quality.collector.state = "unknown";
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_NATIVE_COVERAGE_UNVERIFIED",
    );
  });

  it("rejects stale imports, swapped bindings, misleading DST bounds and missing days", () => {
    const input = fixture();
    input.comparisons[1]!.matomo.lastCheckedAt = "2026-04-04T21:59:59.999Z";
    expect(evaluateProductionAcceptance(input).metrics[2]?.delta).toBeNull();

    input.comparisons[1]!.matomo.lastCheckedAt = fetchedAt;
    input.comparisons[1]!.matomo.dataset.externalSiteId = "3";
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_COMPARISON_SCOPE_MISMATCH",
    );

    input.comparisons[1]!.matomo.dataset.externalSiteId = "2";
    input.comparisons[1]!.period.matomoEnd = "2026-04-04T23:00:00.000Z";
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_COMPARISON_SCOPE_MISMATCH",
    );

    input.comparisons[1]!.period.matomoEnd = end;
    input.comparisons[1]!.timeSeries[5]!.date = dates[4]!;
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_COMPARISON_SCOPE_MISMATCH",
    );
  });

  it("accepts transfer source evidence without a marketing receipt and still checks its fetch time", () => {
    const input = fixture();
    for (const report of input.comparisons) {
      report.matomo.dataset = {
        kind: "transfer",
        id: "saved-transfer",
        label: "FamilyPlan",
        timezone,
        externalSiteId: "2",
        metricDefinition: "matomo-transfer-v1",
      };
      report.matomo.lastCheckedAt = null;
    }
    expect(evaluateProductionAcceptance(input).ready).toBe(true);
    input.comparisons[0]!.matomo.dataThrough = null;
    expect(evaluateProductionAcceptance(input).metrics[0]?.delta).toBeNull();
  });

  it("requires v2 measurements, approved scope, a closed replay window and macro evidence", () => {
    const input = fixture();
    input.sessionScopeVerified = false;
    input.replayWindowClosed = false;
    input.confirmedOutcomesVerified = false;
    const result = evaluateProductionAcceptance(input);
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        "AP05_SESSION_SCOPE_UNVERIFIED",
        "AP05_REPLAY_WINDOW_OPEN",
        "AP05_CONFIRMED_OUTCOMES_UNVERIFIED",
      ]),
    );
    expect(result.metrics.every(({ delta }) => delta === null)).toBe(true);

    input.sessionScopeVerified = true;
    input.replayWindowClosed = true;
    input.confirmedOutcomesVerified = true;
    input.comparisons[0]!.native.metricDefinition = "orbit-native-v1";
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_COMPARISON_SCOPE_MISMATCH",
    );
  });

  it("keeps all other non-comparability reasons blocking after an attestation", () => {
    const input = fixture();
    input.comparisons[0]!.timeSeries[0]!.sessions.reasons.push(
      "MATOMO_SITE_LINK_UNVERIFIED",
    );
    const result = evaluateProductionAcceptance(input);
    expect(result.metrics[0]?.delta).toBeNull();
    input.comparisons[0]!.timeSeries[0]!.sessions.reasons.pop();
    input.quality.days[0]!.missingSessionIdentity = 1;
    expect(evaluateProductionAcceptance(input).blockers).toContain(
      "AP05_NATIVE_COVERAGE_UNVERIFIED",
    );
  });

  it("reports evidence before the minimum period completes without allowing release", () => {
    const input = fixture();
    const shortEndDate = dates[12]!;
    const shortEnd = "2026-04-03T22:00:00.000Z";
    input.quality.period.endDate = shortEndDate;
    input.quality.period.end = shortEnd;
    input.quality.days.pop();
    for (const report of input.comparisons) {
      report.period.endDate = shortEndDate;
      report.period.nativeEnd = shortEnd;
      report.period.matomoEnd = shortEnd;
      report.timeSeries.pop();
    }
    const result = evaluateProductionAcceptance(input);
    expect(result.blockers).toEqual(["AP05_MINIMUM_WINDOW_NOT_MET"]);
    expect(result.metrics[0]?.delta?.relative).toBe(-0.05);
  });
});
