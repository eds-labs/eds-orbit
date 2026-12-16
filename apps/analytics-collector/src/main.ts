import { createAnalyticsStore } from "../../../packages/analytics-store/src/index.ts";
import { collectorConfig } from "./config.ts";
import { buildCollector } from "./server.ts";

const config = collectorConfig();
const store = createAnalyticsStore(config.ANALYTICS_DATABASE_URL);
const app = await buildCollector({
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
