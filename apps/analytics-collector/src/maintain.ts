import { maintainAnalyticsPartitions } from "../../../packages/analytics-store/src/maintenance.ts";
const url = process.env.ANALYTICS_ADMIN_DATABASE_URL;
if (!url) throw new Error("ANALYTICS_ADMIN_CONFIG_REQUIRED");
const watch = process.argv.includes("--watch");
let stopped = false;
let wake: (() => void) | undefined;
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    stopped = true;
    wake?.();
  });
do {
  try {
    for (const offset of [-1, 0, 1, 2]) {
      const at = new Date();
      const month = new Date(
        Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + offset, 1),
      )
        .toISOString()
        .slice(0, 7);
      const result = await maintainAnalyticsPartitions(url, {
        month,
        batchSize: 1000,
      });
      process.stdout.write(JSON.stringify({ month, ...result }) + "\n");
    }
  } catch {
    process.stderr.write("Analytics partition maintenance failed.\n");
    if (!watch) process.exitCode = 1;
  }
  if (watch && !stopped)
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3600000);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
} while (watch && !stopped);
