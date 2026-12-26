import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createServer as createSocket } from "node:net";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { Client } from "pg";
import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { migrateAnalyticsStore } from "../../../packages/analytics-store/src/maintenance.ts";
import { createAnalyticsStore } from "../../../packages/analytics-store/src/index.ts";

async function port() {
  const server = createSocket();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const value = (server.address() as { port: number }).port;
  await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
  return value;
}
async function until(check: () => Promise<boolean>, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("LOCAL_ACCEPTANCE_TIMEOUT");
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

describe.skipIf(process.env.ORBIT_ANALYTICS_ACCEPTANCE !== "1")(
  "installed local analytics acceptance",
  () => {
    it("captures in an external browser through Core outage, survives process restarts, load and backup restore", async () => {
      const base = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
      if (
        base.hostname !== "127.0.0.1" ||
        base.port !== "55432" ||
        !/^\/orbit_test_[a-z0-9_]+$/.test(base.pathname)
      )
        throw new Error("LOCAL_ISOLATED_DATABASE_REQUIRED");
      const suffix = randomBytes(6).toString("hex"),
        name = `orbit_analytics_accept_${suffix}`,
        restore = `orbit_analytics_restore_${suffix}`;
      const adminUrl = new URL(base);
      adminUrl.pathname = "/postgres";
      const admin = new Client({ connectionString: adminUrl.toString() });
      await admin.connect();
      const dbUrl = new URL(base);
      dbUrl.pathname = "/" + name;
      const roles: string[] = [],
        children: ChildProcess[] = [];
      let db: Client | undefined,
        browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      const site = randomUUID(),
        workspace = randomUUID(),
        project = randomUUID(),
        tracking = randomUUID();
      const cp = await port(),
        wp = await port(),
        ap = await port();
      const collector = `http://127.0.0.1:${cp}`,
        website = `http://127.0.0.1:${wp}`;
      const web = createServer((_req, res) => {
        res.setHeader("content-type", "text/html");
        res.end(
          `<html><body><h1>Synthetic external website</h1><script type="module">import {createAnalytics} from '${collector}/orbit-analytics.js'; window.analytics=createAnalytics({endpoint:'${collector}',trackingId:'${tracking}',observationVersion:2,identityConsent:()=> 'synthetic-allowed'});window.ready=true;</script></body></html>`,
        );
      });
      const launch = (file: string, env: Record<string, string>) => {
        const child = spawn(process.execPath, ["--import", "tsx", file], {
          env: { PATH: process.env.PATH, ...env },
          stdio: ["ignore", "pipe", "pipe"],
        });
        // Never print child config/errors: they may include connection diagnostics.
        child.stdout?.resume();
        child.stderr?.resume();
        children.push(child);
        return child;
      };
      try {
        await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
        await migrateAnalyticsStore(dbUrl.toString());
        await migrateAnalyticsStore(dbUrl.toString());
        db = new Client({ connectionString: dbUrl.toString() });
        await db.connect();
        const runtime = async (kind: string) => {
          const role = `analytics_accept_${kind}_${suffix}`;
          roles.push(role);
          const password = randomBytes(24).toString("hex");
          await admin.query(
            `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
          );
          await admin.query(`GRANT orbit_analytics_${kind} TO "${role}"`);
          const u = new URL(dbUrl);
          u.username = role;
          u.password = password;
          return u.toString();
        };
        const ingest = await runtime("ingest"),
          worker = await runtime("worker");
        await db.query(
          `INSERT INTO analytics.sites(workspace_id,project_id,site_id,tracking_id,allowed_origins,consent_required,enabled,retention_days,config_version,valid_until) VALUES($1,$2,$3,$4,$5,true,true,30,1,now()+interval '1 hour')`,
          [workspace, project, site, tracking, [website]],
        );
        execFileSync(process.execPath, ["packages/analytics-sdk/build.mjs"], {
          stdio: "ignore",
        });
        let collect = launch("apps/analytics-collector/src/main.ts", {
          ANALYTICS_DATABASE_URL: ingest,
          ANALYTICS_COLLECTOR_PORT: String(cp),
          ANALYTICS_RATE_LIMIT: "10000",
        });
        await until(async () =>
          fetch(collector + "/health/ready")
            .then((r) => r.ok)
            .catch(() => false),
        );
        await new Promise<void>((r) => web.listen(wp, "127.0.0.1", r));
        // Start the actual Orbit API with this worktree's isolated credentials, then stop only this child.
        const common = execFileSync(
          "git",
          ["rev-parse", "--path-format=absolute", "--git-common-dir"],
          { encoding: "utf8" },
        ).trim();
        const local = join(dirname(common), ".runtime/local.env");
        if (!existsSync(local)) throw new Error("LOCAL_CORE_ENV_REQUIRED");
        const coreEnv = {
          ...parseEnv(readFileSync(local, "utf8")),
          ...parseEnv(readFileSync(".runtime/test.env", "utf8")),
          DATABASE_URL: process.env.TEST_DATABASE_URL!,
          AUTH_DATABASE_URL: process.env.TEST_AUTH_DATABASE_URL!,
          PORT: String(ap),
          LOG_LEVEL: "silent",
          ORBIT_ANALYTICS: "false",
        };
        const core = launch("apps/api/src/main.ts", coreEnv);
        await until(
          async () =>
            fetch(`http://127.0.0.1:${ap}/health`)
              .then((r) => r.ok)
              .catch(() => false),
          60000,
        );
        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage({
          userAgent: "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36",
        });
        let firstBrowserBatch: string | null = null;
        page.on("request", (request) => {
          if (
            request.method() === "POST" &&
            request.url() === collector + "/v1/events"
          )
            firstBrowserBatch ??= request.postData();
        });
        await page.goto(website + "/?secret=never-store");
        await page.waitForFunction(() => Boolean((window as any).ready));
        expect(
          (await db.query("SELECT count(*)::int AS n FROM analytics.inbox"))
            .rows[0].n,
        ).toBe(0);
        await page.evaluate(async () => {
          (window as any).analytics.grantConsent();
          await (window as any).analytics.flush();
        });
        await until(
          async () =>
            (await db!.query("SELECT count(*)::int AS n FROM analytics.inbox"))
              .rows[0].n >= 1,
        );
        await stop(core);
        await db.query(
          "UPDATE analytics.sites SET valid_until=now()-interval '1 hour' WHERE site_id=$1",
          [site],
        );
        expect(
          await fetch(`http://127.0.0.1:${ap}/health`)
            .then(() => true)
            .catch(() => false),
        ).toBe(false);
        await page.evaluate(async () => {
          history.pushState({}, "", "/after-core-stop?token=private");
          await (window as any).analytics.flush();
        });
        await until(
          async () =>
            (await db!.query("SELECT count(*)::int AS n FROM analytics.inbox"))
              .rows[0].n >= 2,
        );
        await stop(collect);
        collect = launch("apps/analytics-collector/src/main.ts", {
          ANALYTICS_DATABASE_URL: ingest,
          ANALYTICS_COLLECTOR_PORT: String(cp),
          ANALYTICS_RATE_LIMIT: "10000",
        });
        await until(async () =>
          fetch(collector + "/health/ready")
            .then((r) => r.ok)
            .catch(() => false),
        );
        const event = {
          id: randomUUID(),
          type: "event",
          name: "load_test",
          timestamp: new Date().toISOString(),
          url: website + "/load",
        };
        const start = performance.now();
        const responses = await Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            fetch(collector + "/v1/events", {
              method: "POST",
              headers: { origin: website, "content-type": "application/json" },
              body: JSON.stringify({
                trackingId: tracking,
                consent: true,
                events: Array.from({ length: 20 }, (_, j) => ({
                  ...event,
                  id: i === 0 && j === 0 ? event.id : randomUUID(),
                })),
              }),
            }),
          ),
        );
        expect(responses.every((r) => r.status === 202)).toBe(true);
        expect(firstBrowserBatch).toBeTruthy();
        const replay = await fetch(collector + "/v1/events", {
          method: "POST",
          headers: { origin: website, "content-type": "application/json" },
          body: firstBrowserBatch,
        });
        expect(replay.status).toBe(202);
        expect(await replay.json()).toEqual({
          status: "accepted",
          received: 1,
          accepted: 0,
          duplicates: 1,
        });
        let work = launch("apps/analytics-collector/src/worker.ts", {
          ANALYTICS_WORKER_DATABASE_URL: worker,
        });
        await until(
          async () =>
            (await db!.query("SELECT count(*)::int AS n FROM analytics.events"))
              .rows[0].n === 1002,
          60000,
        );
        await stop(work);
        work = launch("apps/analytics-collector/src/worker.ts", {
          ANALYTICS_WORKER_DATABASE_URL: worker,
        });
        const rows = (await db.query("SELECT payload FROM analytics.events"))
          .rows;
        expect(JSON.stringify(rows)).not.toContain("never-store");
        expect(JSON.stringify(rows)).not.toContain("token=private");
        await stop(work);
        await stop(collect);
        const importScope = {
          workspaceId: workspace,
          projectId: project,
          siteId: site,
        };
        const historySpec = {
          id: randomUUID(),
          connectionId: randomUUID(),
          externalSiteId: "1",
          metricDefinition: "synthetic-matomo-test-v1",
          timezone: "Europe/Berlin",
          startDate: "2024-03-31",
          endDate: "2024-03-31",
          targetConfigVersion: 1,
          reports: ["daily" as const],
          goalMappings: [],
        };
        const importStore = createAnalyticsStore(await runtime("import"));
        const restoredReportUrl = new URL(await runtime("report"));
        restoredReportUrl.pathname = "/" + restore;
        try {
          await importStore.createImport(importScope, historySpec);
          for (const version of [1, 2])
            await importStore.applyImportBatch(importScope, {
              importId: historySpec.id,
              batchId: randomUUID(),
              expectedCheckpoint: version - 1,
              correctionVersion: version,
              rows: [
                {
                  report: "daily",
                  reportMethod: "VisitsSummary.get",
                  date: "2024-03-31",
                  rowKey: "summary",
                  label: "Synthetic summary",
                  metrics: { sessions: 30 + version },
                  sourceReceivedAt: new Date().toISOString(),
                  complete: true,
                  limitations: ["SYNTHETIC_TEST_FIXTURE"],
                },
              ],
              cursor: { date: "2024-03-31", report: "daily", offset: 1 },
              complete: version === 2,
            });
        } finally {
          await importStore.close();
        }
        // Server-native logical backup/restore; only random synthetic database names reach Docker.
        const dump = execFileSync(
          "docker",
          [
            "exec",
            "eds-orbit-local-postgres-1",
            "pg_dump",
            "-U",
            base.username,
            "-Fc",
            name,
          ],
          { maxBuffer: 32 * 1024 * 1024 },
        );
        await admin.query(`CREATE DATABASE "${restore}" TEMPLATE template0`);
        execFileSync(
          "docker",
          [
            "exec",
            "-i",
            "eds-orbit-local-postgres-1",
            "pg_restore",
            "-U",
            base.username,
            "-d",
            restore,
          ],
          { input: dump, stdio: ["pipe", "ignore", "pipe"] },
        );
        const restoredUrl = new URL(dbUrl);
        restoredUrl.pathname = "/" + restore;
        const restored = new Client({
          connectionString: restoredUrl.toString(),
        });
        await restored.connect();
        try {
          expect(
            (
              await restored.query(
                "SELECT count(*)::int AS n FROM analytics.events",
              )
            ).rows[0].n,
          ).toBe(1002);
          expect(
            (
              await restored.query(
                "SELECT count(*)::int n FROM analytics.historical_row_versions",
              )
            ).rows[0].n,
          ).toBe(2);
          const restoredReport = createAnalyticsStore(
            restoredReportUrl.toString(),
          );
          try {
            expect(
              await restoredReport.readRealtime(importScope, "orbit-native-v2"),
            ).toMatchObject({
              metricDefinition: "orbit-native-v2",
              metrics: {
                pageviews: 2,
                events: 0,
                sessions: 1,
                visitors: 1,
                pageviewsPerSession: 2,
                sessionsWithPageviews: 1,
                eventOnlySessions: 0,
                averageLastPageDwellSeconds: null,
                bounceRate: 0,
              },
            });
            const history = await restoredReport.readHistory(importScope, {
              connectionId: historySpec.connectionId,
              externalSiteId: historySpec.externalSiteId,
              startDate: historySpec.startDate,
              endDate: historySpec.endDate,
            });
            expect(history.rows).toHaveLength(1);
            expect(history.rows[0]).toMatchObject({
              source: "matomo-import",
              correctionVersion: 2,
              metrics: { sessions: 32 },
              metricDefinition: "synthetic-matomo-test-v1",
            });
            expect(
              await restoredReport.readImportStatus(
                importScope,
                historySpec.id,
              ),
            ).toMatchObject({ checkpoint: 2, status: "complete" });
          } finally {
            await restoredReport.close();
          }
        } finally {
          await restored.end();
        }
        mkdirSync(".runtime/analytics-evidence", { recursive: true });
        writeFileSync(
          ".runtime/analytics-evidence/acceptance.json",
          JSON.stringify({
            at: new Date().toISOString(),
            events: 1002,
            loadEvents: 1000,
            concurrentRequests: 50,
            elapsedMs: Math.round(performance.now() - start),
            coreStopped: true,
            collectorRestarted: true,
            workerRestarted: true,
            backupRestore: true,
            importedHistoryRestored: true,
            importedCorrectionRevisions: 2,
          }),
        );
      } finally {
        await browser?.close();
        await Promise.all(children.map(stop));
        await new Promise<void>((r) => web.close(() => r()));
        await db?.end();
        await admin.query(`DROP DATABASE IF EXISTS "${restore}"`);
        await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
        for (const role of roles)
          await admin.query(`DROP ROLE IF EXISTS "${role}"`);
        await admin.end();
      }
    }, 180000);
  },
);
