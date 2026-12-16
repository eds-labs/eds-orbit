import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import {
  importSpecSchema,
  importedRowSchema,
  importBatchSchema,
} from "./import-contract.ts";
const spec = {
  id: randomUUID(),
  connectionId: randomUUID(),
  externalSiteId: "1",
  metricDefinition: "matomo-original-v1",
  timezone: "Europe/Berlin",
  startDate: "2024-02-29",
  endDate: "2024-03-01",
  targetConfigVersion: 1,
  reports: ["daily"],
};
const row = {
  report: "daily",
  reportMethod: "VisitsSummary.get",
  date: "2024-02-29",
  rowKey: "summary",
  label: "All",
  metrics: { sessions: null, visitors: 5 },
  sourceReceivedAt: "2026-12-16T12:00:00Z",
  complete: false,
};
describe("historical aggregate input boundaries", () => {
  it("keeps missing values unknown, requires explicit money currency and rejects raw page URL components", () => {
    expect(importedRowSchema.parse(row).metrics).toEqual({
      sessions: null,
      visitors: 5,
    });
    expect(
      importedRowSchema.safeParse({ ...row, metrics: { revenueMicros: 1 } })
        .success,
    ).toBe(false);
    expect(
      importedRowSchema.safeParse({
        ...row,
        currency: "EUR",
        metrics: { revenueMicros: -100 },
      }).success,
    ).toBe(true);
    for (const label of [
      "https://site.test/?email=private",
      "/path?token=private",
      "https://user:pass@site.test/",
      "/path#private",
    ])
      expect(
        importedRowSchema.safeParse({ ...row, report: "page", label }).success,
      ).toBe(false);
    expect(
      importedRowSchema.safeParse({
        ...row,
        metrics: { visitors: 1, email: "private" },
      }).success,
    ).toBe(false);
  });
  it("bounds dates, batches and source provenance without accepting arbitrary cursor payloads", () => {
    expect(importSpecSchema.safeParse(spec).success).toBe(true);
    expect(
      importSpecSchema.safeParse({ ...spec, startDate: "2023-02-29" }).success,
    ).toBe(false);
    expect(
      importSpecSchema.safeParse({ ...spec, endDate: "2026-01-01" }).success,
    ).toBe(false);
    const batch = {
      importId: spec.id,
      batchId: randomUUID(),
      expectedCheckpoint: 0,
      correctionVersion: 1,
      rows: [row],
      cursor: { date: "2024-02-29", report: "daily", offset: 0 },
      complete: false,
    };
    expect(
      importBatchSchema.safeParse({
        ...batch,
        cursor: { ...batch.cursor, token: "private" },
      }).success,
    ).toBe(false);
    expect(
      importBatchSchema.safeParse({ ...batch, rows: Array(501).fill(row) })
        .success,
    ).toBe(false);
  });
});
