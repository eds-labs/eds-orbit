import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { it, expect } from "vitest";
it("signals healthy, backlog/quarantine and unreachable monitoring without leaking credentials", async () => {
  let queue: unknown = {
    pending: "0",
    quarantined: "0",
    oldestPendingAgeSeconds: null,
    expiredSites: "0",
  };
  const token = "synthetic-monitor-token-000000000000000000";
  const server = createServer((req, res) => {
    expect(req.headers.authorization).toBe(`Bearer ${token}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ queue }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/metrics`;
  const run = () =>
    new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "apps/analytics-collector/src/monitor.ts"],
        {
          env: {
            PATH: process.env.PATH,
            ANALYTICS_MONITOR_URL: url,
            ANALYTICS_METRICS_TOKEN: token,
          },
        },
      );
      let output = "";
      child.stdout.on("data", (x) => (output += x));
      child.stderr.on("data", (x) => (output += x));
      child.on("error", reject);
      child.on("exit", (code) => resolve({ code, output }));
    });
  try {
    expect((await run()).code).toBe(0);
    queue = {
      pending: "2",
      quarantined: "1",
      oldestPendingAgeSeconds: 120,
      expiredSites: "1",
    };
    const alert = await run();
    expect(alert.code).toBe(2);
    expect(alert.output).toContain("PROCESSING_LAG");
    expect(alert.output).not.toContain(token);
    queue = {
      pending: 0,
      quarantined: 0,
      expiredSites: 0,
      oldestPendingAgeSeconds: null,
      derivedPending: 2,
      derivedOldestAgeSeconds: 120,
    };
    const derived = await run();
    expect(derived.code).toBe(2);
    expect(derived.output).toContain("AGGREGATION_LAG");
    queue = {
      pending: 0,
      quarantined: 0,
      expiredSites: 0,
      worker: { state: "unavailable" },
    };
    const stoppedWorker = await run();
    expect(stoppedWorker.code).toBe(2);
    expect(stoppedWorker.output).toContain("WORKER_HEARTBEAT_STALE");
    queue = {};
    expect((await run()).code).toBe(1);
    queue = null;
    expect((await run()).code).toBe(1);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
  expect((await run()).code).toBe(1);
});
