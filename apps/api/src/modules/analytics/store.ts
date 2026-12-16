import { createAnalyticsStore } from "../../../../../packages/analytics-store/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { DomainError } from "../../shared.ts";
export function analyticsProvisionStore() {
  const url = loadConfig().ANALYTICS_PROVISION_DATABASE_URL;
  if (!url) throw new DomainError("ANALYTICS_STORE_UNCONFIGURED", 503);
  return createAnalyticsStore(url);
}
