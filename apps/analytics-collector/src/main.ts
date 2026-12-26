import { readFile } from "node:fs/promises";
import { createAnalyticsStore } from "../../../packages/analytics-store/src/index.ts";
import { collectorConfig } from "./config.ts";
import { buildCollector } from "./server.ts";
import { loadLocalGeography } from "./geoip.ts";

const config = collectorConfig();
const store = createAnalyticsStore(config.ANALYTICS_DATABASE_URL);
const sdk = await readFile(
  new URL(
    "../../../packages/analytics-sdk/dist/orbit-analytics.js",
    import.meta.url,
  ),
  "utf8",
);
const geoLookup = config.ANALYTICS_GEO_SITE_IDS.size
  ? await loadLocalGeography(
      config.ANALYTICS_GEO_MODE,
      config.ANALYTICS_GEO_DATABASE_FILE,
      config.ANALYTICS_GEO_TRUSTED_PEERS,
    )
  : undefined;
if (config.ANALYTICS_GEO_MODE !== "off" && !geoLookup)
  process.stderr.write("Analytics local geography is unavailable.\n");
const app = await buildCollector({
  geoLookup,
  geoSiteIds: config.ANALYTICS_GEO_SITE_IDS,
  sdk,
  store,
  maxRequestsPerMinute: config.ANALYTICS_RATE_LIMIT,
  metricsToken: config.ANALYTICS_METRICS_TOKEN,
  excludedIps: new Set(
    config.ANALYTICS_EXCLUDED_IPS.split(",")
      .map((ip) => ip.trim())
      .filter(Boolean),
  ),
});
app.addHook("onClose", async () => {
  await store.close();
});
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    void app.close();
  });
try {
  await app.listen({
    host: config.ANALYTICS_COLLECTOR_HOST,
    port: config.ANALYTICS_COLLECTOR_PORT,
  });
} catch {
  process.stderr.write("Analytics collector could not start.\n");
  await app.close();
  process.exitCode = 1;
}
