import { afterEach, describe, expect, it, vi } from "vitest";
const create = vi.hoisted(() => vi.fn(() => ({ marker: "report-only" })));
vi.mock(
  "../../../../../packages/analytics-store/src/index.ts",
  async (original) => ({
    ...(await original<object>()),
    createAnalyticsStore: create,
  }),
);
import { analyticsReportStore, analyticsImportStore } from "./store.ts";
afterEach(() => {
  vi.unstubAllEnvs();
  create.mockClear();
});
describe("analytics report role selection", () => {
  it("requires a separate read role even when provisioning is configured", () => {
    vi.stubEnv("ANALYTICS_REPORT_DATABASE_URL", "");
    vi.stubEnv(
      "ANALYTICS_PROVISION_DATABASE_URL",
      "postgres://synthetic-provision@127.0.0.1/synthetic",
    );
    expect(() => analyticsReportStore()).toThrow(
      "ANALYTICS_REPORT_STORE_UNCONFIGURED",
    );
    expect(create).not.toHaveBeenCalled();
  });
  it("uses only the explicitly configured report credential", () => {
    const url = "postgres://synthetic-report@127.0.0.1/synthetic";
    vi.stubEnv("ANALYTICS_REPORT_DATABASE_URL", url);
    analyticsReportStore();
    expect(create).toHaveBeenCalledExactlyOnceWith(url);
  });
});

it("requires a dedicated historical import role with no fallback", () => {
  vi.stubEnv("ANALYTICS_IMPORT_DATABASE_URL", "");
  vi.stubEnv(
    "ANALYTICS_REPORT_DATABASE_URL",
    "postgres://synthetic-report@127.0.0.1/synthetic",
  );
  vi.stubEnv(
    "ANALYTICS_PROVISION_DATABASE_URL",
    "postgres://synthetic-provision@127.0.0.1/synthetic",
  );
  expect(() => analyticsImportStore()).toThrow(
    "ANALYTICS_IMPORT_STORE_UNCONFIGURED",
  );
  expect(create).not.toHaveBeenCalled();
  const url = "postgres://synthetic-import@127.0.0.1/synthetic";
  vi.stubEnv("ANALYTICS_IMPORT_DATABASE_URL", url);
  analyticsImportStore();
  expect(create).toHaveBeenCalledExactlyOnceWith(url);
});
