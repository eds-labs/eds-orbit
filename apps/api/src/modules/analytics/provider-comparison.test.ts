import { describe, expect, it } from "vitest";
import type {
  SavedMatomoDataset,
  SavedMatomoRow,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import {
  hasMatomoEvidence,
  pairedMetric,
  reportDaysWithValues,
  sumMeasured,
} from "./provider-comparison-calculation.ts";
import { providerComparisonQuery } from "./provider-comparison.ts";

const date = "2026-12-01";
const now = new Date("2026-12-04T00:00:00Z");
const dataset: SavedMatomoDataset = {
  kind: "marketing",
  id: "connector",
  label: "FamilyPlan fixture",
  timezone: "Europe/Berlin",
  externalSiteId: "2",
  metricDefinition: "matomo-marketing-reports-v1",
};
const saved = (values: Partial<SavedMatomoRow> = {}): SavedMatomoRow => ({
  id: "synthetic",
  date,
  reportMethod: "VisitsSummary.get",
  label: "site:all",
  metrics: { sessions: 15 },
  complete: false,
  limitations: [],
  currency: "EUR",
  sourceUpdatedAt: "2026-12-01T22:00:00Z",
  sourceReceivedAt: "2026-12-02T00:00:00Z",
  correctionVersion: 1,
  deleted: false,
  ...values,
});
const afterClose = "2026-12-01T23:01:00Z";
const page = (rows: SavedMatomoRow[]) => ({
  rows,
  totalRows: rows.length,
  dataThrough: null,
  lastCheckedAt: null,
  missingDays: [],
});

describe("AP03 provider comparison", () => {
  it("calculates observed count deltas without rounding or replacing a true zero", () => {
    const row = (key: string, native: number, matomo: number) =>
      pairedMetric({ key, label: key, native, matomo });
    expect(row("sessions", 19, 15).delta).toEqual({
      absolute: 4,
      relative: 4 / 15,
    });
    expect(row("pageviews", 19, 21).delta).toEqual({
      absolute: -2,
      relative: -2 / 21,
    });
    expect(row("pageviews", 19, 0).delta).toEqual({
      absolute: 19,
      relative: null,
    });
    expect(row("pageviews", 0, 0).delta).toEqual({
      absolute: 0,
      relative: null,
    });
    expect(
      pairedMetric({
        key: "rate",
        label: "rate",
        unit: "ratio",
        native: 0.5,
        matomo: 0.25,
      }).delta?.percentagePoints,
    ).toBe(25);
  });

  it("leaves non-equivalent, insufficient, and missing measurements without a delta", () => {
    const normal = {
      key: "sessions",
      label: "sessions",
      native: 19,
      matomo: 15,
    };
    expect(
      pairedMetric({ ...normal, context: ["SESSION_DEFINITIONS_UNVERIFIED"] }),
    ).toMatchObject({
      status: "non_comparable",
      native: 19,
      matomo: 15,
      delta: null,
    });
    expect(
      pairedMetric({ ...normal, limits: ["NATIVE_DAY_COVERAGE_UNCONFIRMED"] }),
    ).toMatchObject({ status: "limited", delta: null });
    expect(pairedMetric({ ...normal, matomo: null })).toMatchObject({
      status: "missing",
      matomo: null,
      delta: null,
    });
    expect(sumMeasured([8, null])).toBeNull();
    expect(sumMeasured([Number.MAX_SAFE_INTEGER, 1])).toBeNull();
    expect(sumMeasured([0, 0])).toBe(0);
  });

  it("recognizes exact, closed scalar evidence and refuses pre-close or ambiguous rows", () => {
    const closed = saved({ sourceUpdatedAt: afterClose });
    expect(hasMatomoEvidence([closed], dataset, date, now)).toBe(true);
    expect(hasMatomoEvidence([saved()], dataset, date, now)).toBe(false);
    expect(hasMatomoEvidence([closed, closed], dataset, date, now)).toBe(false);
    expect(
      hasMatomoEvidence(
        [{ ...closed, complete: true }],
        { ...dataset, kind: "transfer" },
        date,
        now,
      ),
    ).toBe(true);
    expect(
      hasMatomoEvidence([closed], { ...dataset, kind: "transfer" }, date, now),
    ).toBe(false);
    expect(
      hasMatomoEvidence(
        [{ ...closed, reportMethod: "Goals.get", label: "goal:1" }],
        dataset,
        date,
        now,
      ),
    ).toBe(false);
  });

  it("keeps explicit zero, missing next day, and the pageview denominator separate", () => {
    const days = reportDaysWithValues({
      dates: [date, "2026-12-02"],
      dataset,
      visits: page([
        saved({
          sourceUpdatedAt: afterClose,
          metrics: { sessions: 0, pageviews: 9 },
        }),
      ]),
      actions: page([
        saved({
          sourceUpdatedAt: afterClose,
          reportMethod: "Actions.get",
          metrics: { pageviews: 0 },
        }),
      ]),
      now,
    });
    expect(days.get(date)).toMatchObject({
      sessions: 0,
      pageviews: 0,
      pageviewMethod: "Actions.get",
      sessionEvidence: true,
      pageviewEvidence: true,
    });
    expect(days.get("2026-12-02")).toMatchObject({
      sessions: null,
      pageviews: null,
      sessionEvidence: false,
    });
  });

  it("accepts a bounded explicit saved dataset and rejects mixed bindings and unpaired dates", () => {
    const query = {
      datasetKind: "transfer",
      importId: "11111111-1111-4111-8111-111111111111",
      startDate: date,
      endDate: date,
    };
    expect(providerComparisonQuery.parse(query)).toMatchObject({
      segment: "all",
      metricDefinition: "orbit-native-v2",
    });
    expect(
      providerComparisonQuery.safeParse({
        ...query,
        connectionId: query.importId,
      }).success,
    ).toBe(false);
    expect(
      providerComparisonQuery.safeParse({ ...query, endDate: "2027-12-02" })
        .success,
    ).toBe(false);
    expect(
      providerComparisonQuery.safeParse({ ...query, endDate: "2026-11-30" })
        .success,
    ).toBe(false);
  });
});
