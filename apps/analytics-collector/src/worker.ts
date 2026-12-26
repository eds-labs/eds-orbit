import { createAnalyticsStore } from "../../../packages/analytics-store/src/index.ts";

// A distinct worker role can discover pending tenants; the HTTP role cannot.
const databaseUrl = process.env.ANALYTICS_WORKER_DATABASE_URL;
if (!databaseUrl || !/^postgres(?:ql)?:\/\//.test(databaseUrl))
  throw new Error("ANALYTICS_WORKER_CONFIG_INVALID");
const store = createAnalyticsStore(databaseUrl);
let stopped = false;
let retainedAt = 0;
let heartbeatAt = -Infinity;
async function recordProgress() {
  const now = performance.now();
  if (now - heartbeatAt < 20_000) return;
  await store.recordWorkerHeartbeat();
  heartbeatAt = now;
}
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    stopped = true;
  });
try {
  while (!stopped) {
    try {
      const { unmappedBusinessConversions } = await store.processPending(
        100,
        recordProgress,
      );
      await recordProgress();
      if (unmappedBusinessConversions)
        process.stderr.write(
          JSON.stringify({
            level: "warn",
            code: "ANALYTICS_BUSINESS_GOAL_UNMAPPED",
            count: unmappedBusinessConversions,
          }) + "\n",
        );
      if (Date.now() - retainedAt >= 60_000) {
        await store.runRetention(20, 1000);
        retainedAt = Date.now();
      }
    } catch {
      process.stderr.write("Analytics worker batch unavailable; retrying.\n");
    }
    if (!stopped) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
} finally {
  await store.close();
}
