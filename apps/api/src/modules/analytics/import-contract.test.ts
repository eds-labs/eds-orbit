import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  analyticsImportInput,
  analyticsHistoryQuery,
} from "./import-contract.ts";
import { historicalMatomoRow } from "../marketing/analytics/history-source.ts";
it("bounds explicit historical bindings, dates, mappings and minimizes source labels without inventing raw events", () => {
  const input = {
    connectionId: randomUUID(),
    matomoSiteId: "17",
    timezone: "UTC",
    startDate: "2026-01-01",
    endDate: "2026-01-02",
  };
  for (const patch of [
    { endDate: "2027-01-02" },
    { startDate: "2026-02-30" },
    { reports: ["daily", "daily"] },
    { matomoSiteId: randomUUID() },
    { timezone: "invalid" },
  ])
    expect(analyticsImportInput.safeParse({ ...input, ...patch }).success).toBe(
      false,
    );
  expect(
    analyticsHistoryQuery.safeParse({
      importId: randomUUID(),
      startDate: "2026-01-01",
      endDate: "2026-01-02",
      limit: 501,
    }).success,
  ).toBe(false);
  const row = historicalMatomoRow({
    id: randomUUID(),
    version: 2,
    updatedAt: new Date("2026-01-03T00:00:00.000Z"),
    data: {
      reportMethod: "Actions.getPageUrls",
      externalId: "a".repeat(64),
      campaign: "https://user:pass@example.test/page?token=private#secret",
      date: "2026-01-01",
      currency: "EUR",
      pageviews: 2,
      revenueMicros: -100,
      complete: false,
      missingFromLatest: true,
      providerFetchedAt: "2026-01-02T00:00:00.000Z",
    },
  });
  expect(row).toMatchObject({
    report: "page",
    reportMethod: "Actions.getPageUrls",
    label: "https://example.test/page",
    correctionVersion: 2,
    metrics: { pageviews: 2, revenueMicros: -100, sessions: null },
    complete: false,
    deleted: true,
    sourceUpdatedAt: "2026-01-02T00:00:00.000Z",
    sourceReceivedAt: "2026-01-03T00:00:00.000Z",
  });
  expect(row).not.toHaveProperty("events");
});

it("restores a removed source row only through an explicit newer source revision", () => {
  const fixture = {
    id: randomUUID(),
    version: 3,
    updatedAt: new Date(),
    data: {
      reportMethod: "Actions.getEntryPageUrls",
      externalId: "b".repeat(64),
      campaign: "https://example.test/",
      date: "2026-01-01",
      currency: "EUR",
      pageviews: 5,
      missingFromLatest: true,
    },
  };
  expect(historicalMatomoRow(fixture)).toMatchObject({
    deleted: true,
    correctionVersion: 3,
  });
  expect(
    historicalMatomoRow({
      ...fixture,
      version: 4,
      data: { ...fixture.data, missingFromLatest: false },
    }),
  ).toMatchObject({
    deleted: false,
    correctionVersion: 4,
    metrics: { pageviews: 5 },
  });
});
