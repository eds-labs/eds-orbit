export {};
/** Read-only alert probe; exit 2 means an observed processing/configuration alert. */
const endpoint = process.env.ANALYTICS_MONITOR_URL;
const token = process.env.ANALYTICS_METRICS_TOKEN;
if (!endpoint || !token) throw new Error("ANALYTICS_MONITOR_CONFIG_REQUIRED");
try {
  const url = new URL(endpoint);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("INVALID_URL");
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!response.ok) throw new Error("UNAVAILABLE");
  const body = (await response.json()) as {
    queue?: {
      pending?: string;
      quarantined?: string;
      oldestPendingAgeSeconds?: number;
      expiredSites?: string;
    };
  };
  const q = body.queue;
  if (!q) throw new Error("METRICS_MISSING");
  const alerts = [
    Number(q.quarantined) > 0 ? "QUARANTINED_EVENTS" : null,
    Number(q.oldestPendingAgeSeconds) > 60 ? "PROCESSING_LAG" : null,
    Number(q.expiredSites) > 0 ? "CONFIGURATION_EXPIRED" : null,
  ].filter(Boolean);
  process.stdout.write(
    JSON.stringify({ status: alerts.length ? "alert" : "ok", alerts }) + "\n",
  );
  if (alerts.length) process.exitCode = 2;
} catch {
  process.stderr.write("Analytics monitoring unavailable.\n");
  process.exitCode = 1;
}
