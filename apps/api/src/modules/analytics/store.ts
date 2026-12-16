import { createAnalyticsStore } from "../../../../../packages/analytics-store/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { DomainError } from "../../shared.ts";
export function analyticsProvisionStore() {
  const url = loadConfig().ANALYTICS_PROVISION_DATABASE_URL;
  if (!url) throw new DomainError("ANALYTICS_STORE_UNCONFIGURED", 503);
  return createAnalyticsStore(url);
}

/** Reporting has its own read-only database role; never falls back to ingestion or provision credentials. */
export function analyticsReportStore() {
  const url = loadConfig().ANALYTICS_REPORT_DATABASE_URL;
  if (!url) throw new DomainError("ANALYTICS_REPORT_STORE_UNCONFIGURED", 503);
  return createAnalyticsStore(url);
}

/** Historical transfer has its own role; never falls back to report/provision credentials. */
export function analyticsImportStore() {
  const url = loadConfig().ANALYTICS_IMPORT_DATABASE_URL;
  if (!url) throw new DomainError("ANALYTICS_IMPORT_STORE_UNCONFIGURED", 503);
  return createAnalyticsStore(url);
}
