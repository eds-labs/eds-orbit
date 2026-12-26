import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";
import { scopedBrowserId } from "./business-observation.ts";
import { describe, it, expect } from "vitest";
import {
  createAnalyticsStore,
  migrateAnalyticsStore,
  type AnalyticsSite,
} from "./index.ts";

async function installV7(client: Client) {
  const directory = new URL("../migrations/", import.meta.url);
  await client.query(
    "CREATE TABLE public.orbit_analytics_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
  );
  for (const name of (await readdir(directory))
    .filter((file) => /^00[1-7]_.*\.sql$/.test(file))
    .sort()) {
    const source = await readFile(new URL(name, directory), "utf8");
    await client.query(source);
    await client.query(
      "INSERT INTO public.orbit_analytics_migrations(version,checksum) VALUES($1,$2)",
      [name, createHash("sha256").update(source).digest("hex")],
    );
  }
}

const scopeOf = (site: AnalyticsSite) => ({
  workspaceId: site.workspaceId,
  projectId: site.projectId,
  siteId: site.id,
});
function newSite(): AnalyticsSite {
  return {
    id: randomUUID(),
    workspaceId: randomUUID(),
    projectId: randomUUID(),
    trackingId: randomUUID(),
    allowedOrigins: ["https://example.test"],
    consentRequired: true,
    enabled: true,
    retentionDays: 730,
    configVersion: 1,
    validUntil: new Date(Date.now() + 3_600_000),
  };
}
const inputFor = (day: string, timezone = "UTC") => ({
  startDate: day,
  endDate: day,
  timezone,
});
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

function pastBerlinFallDay() {
  const today = new Date();
  function lastSunday(year: number) {
    const day = new Date(Date.UTC(year, 9, 31));
    day.setUTCDate(day.getUTCDate() - day.getUTCDay());
    return day;
  }
  const currentYear = lastSunday(today.getUTCFullYear());
  return dayOf(
    +today - +currentYear > 2 * 86_400_000
      ? currentYear
      : lastSunday(today.getUTCFullYear() - 1),
  );
}

describe.skipIf(process.env.ORBIT_ANALYTICS_DB_TEST !== "1")(
  "durable analytics quality",
  () => {
    it("preserves populated v7 history and distinguishes monitored zero, outage, gaps, test-site isolation and processing", async () => {
      const base = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
      if (
        base.hostname !== "127.0.0.1" ||
        base.port !== "55432" ||
        !/^\/orbit_test_[a-z0-9_]+$/.test(base.pathname)
      )
        throw new Error("ISOLATED_LOCAL_TEST_DATABASE_REQUIRED");
      const suffix = randomBytes(6).toString("hex");
      const dbName = "orbit_analytics_quality_" + suffix;
      const adminUrl = new URL(base);
      adminUrl.pathname = "/postgres";
      const admin = new Client({ connectionString: adminUrl.toString() });
      await admin.connect();
      const dbUrl = new URL(base);
      dbUrl.pathname = "/" + dbName;
      const stores: ReturnType<typeof createAnalyticsStore>[] = [];
      const roles: string[] = [];
      let db: Client | undefined;
      try {
        await admin.query(`CREATE DATABASE "${dbName}" TEMPLATE template0`);
        db = new Client({ connectionString: dbUrl.toString() });
        await db.connect();
        await installV7(db);
        const site = newSite();
        const different = newSite();
        const testSite = {
          ...newSite(),
          workspaceId: site.workspaceId,
          projectId: site.projectId,
        };
        for (const config of [site, different, testSite]) {
          await db.query(
            "INSERT INTO analytics.sites(workspace_id,project_id,site_id,tracking_id,allowed_origins,consent_required,enabled,retention_days,config_version,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            [
              config.workspaceId,
              config.projectId,
              config.id,
              config.trackingId,
              config.allowedOrigins,
              config.consentRequired,
              config.enabled,
              config.retentionDays,
              config.configVersion,
              config.validUntil,
            ],
          );
        }
        const make = async (
          group: "ingest" | "worker" | "report" | "monitor",
        ) => {
          const role =
            "analytics_quality_" + group + "_" + suffix + "_" + roles.length;
          const password = randomBytes(24).toString("hex");
          roles.push(role);
          await admin.query(
            `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
          );
          await admin.query(`GRANT orbit_analytics_${group} TO "${role}"`);
          const url = new URL(dbUrl);
          url.username = role;
          url.password = password;
          const store = createAnalyticsStore(url.toString());
          stores.push(store);
          return store;
        };

        const historicalAt = new Date(Date.now() - 2 * 86_400_000);
        const historicalId = randomUUID();
        await db.query(
          "INSERT INTO analytics.events(workspace_id,project_id,site_id,event_id,occurred_at,received_at,payload) VALUES($1,$2,$3,$4,$5,$5,$6)",
          [
            site.workspaceId,
            site.projectId,
            site.id,
            historicalId,
            historicalAt,
            {
              id: historicalId,
              occurredAt: historicalAt.toISOString(),
              type: "pageview",
              url: "https://example.test/",
            },
          ],
        );
        await migrateAnalyticsStore(dbUrl.toString());
        await migrateAnalyticsStore(dbUrl.toString());
        const ingest = await make("ingest");
        const worker = await make("worker");
        const report = await make("report");
        const monitor = await make("monitor");
        const legacy = inputFor(dayOf(historicalAt));
        expect(
          (await report.readReport(scopeOf(site), legacy)).metrics.pageviews,
        ).toBe(1);
        expect(
          (await report.readDataQuality(scopeOf(site), legacy)).days[0],
        ).toMatchObject({
          status: "partial",
          observedEvents: 1,
          acceptedEvents: null,
          reasons: expect.arrayContaining([
            "NO_SITE_POLICY_EVIDENCE",
            "INCOMPLETE_SERVICE_MONITORING",
          ]),
        });
        expect(
          (await report.readDataQuality(scopeOf(different), legacy)).days[0],
        ).toMatchObject({
          status: "unknown",
          observedEvents: null,
          acceptedEvents: null,
        });
        await expect(
          monitor.scoped(scopeOf(site), (c) =>
            c.query("SELECT * FROM analytics.events"),
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(worker.recordCollectorProbe(true)).rejects.toMatchObject({
          code: "42501",
        });
        await expect(monitor.recordWorkerHeartbeat()).rejects.toMatchObject({
          code: "42501",
        });

        const event = {
          id: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: "pageview" as const,
          url: "https://example.test/",
        };
        expect(await ingest.enqueue(site, [event, event])).toEqual({
          accepted: 1,
          duplicates: 1,
        });
        expect(await ingest.enqueue(testSite, [event])).toEqual({
          accepted: 1,
          duplicates: 0,
        });
        await ingest.recordRejectedRequest(site);
        await monitor.recordCollectorProbe(false);
        await worker.recordWorkerHeartbeat();
        const current = inputFor(event.occurredAt.slice(0, 10));
        const queued = await report.readDataQuality(scopeOf(site), current);
        expect(queued.collector.state).toBe("unavailable");
        expect(queued.worker.state).toBe("healthy");
        expect(queued.days[0]).toMatchObject({
          status: "open",
          acceptedEvents: 1,
          duplicateEvents: 1,
          rejectedRequests: 1,
          pendingEvents: 1,
        });
        await worker.processBatch(scopeOf(site));
        await worker.close();
        const restarted = await make("worker");
        await restarted.processBatch(scopeOf(site));
        const processed = await report.readDataQuality(scopeOf(site), current);
        expect(processed.days[0]).toMatchObject({
          processedEvents: 1,
          observedEvents: 1,
          pendingEvents: 0,
        });
        expect(processed.watermarks).toMatchObject({
          occurredAt: event.occurredAt,
          receivedAt: expect.any(String),
          processedAt: expect.any(String),
        });
        expect(processed.diagnostics).toMatchObject({
          missingSessionIdentity: 1,
          missingVisitorIdentity: 1,
        });
        expect(
          (await report.readDataQuality(scopeOf(testSite), current)).days[0],
        ).toMatchObject({
          acceptedEvents: 1,
          duplicateEvents: null,
          processedEvents: null,
          pendingEvents: 1,
          observedEvents: null,
        });
        expect(
          (await report.readDataQuality(scopeOf(different), current)).days[0]
            .acceptedEvents,
        ).toBeNull();

        const browserScope = scopeOf(site);
        const origin = "https://example.test";
        const sessionId = scopedBrowserId(
          browserScope,
          origin,
          "session",
          randomUUID(),
        );
        const conflicted = [1, 2].map((sessionSequence) => ({
          ...event,
          id: scopedBrowserId(browserScope, origin, "event", randomUUID()),
          sessionId,
          visitorId: scopedBrowserId(
            browserScope,
            origin,
            "visitor",
            randomUUID(),
          ),
          source: "browser" as const,
          observationVersion: 2 as const,
          sessionSequence,
        }));
        await ingest.enqueue(site, conflicted);
        await restarted.processBatch(browserScope);
        const v2 = await report.readDataQuality(browserScope, {
          ...current,
          metricDefinition: "orbit-native-v2",
        });
        expect(v2.days[0]).toMatchObject({
          observedEvents: 2,
          missingSessionIdentity: 2,
          missingVisitorIdentity: 2,
          reasons: expect.arrayContaining(["SESSION_IDENTITY_CONFLICT"]),
        });

        // Seed infrastructure evidence for a synthetic closed 25-hour calendar day.
        const dst = pastBerlinFallDay();
        await db.query(
          `WITH times AS (
           SELECT $1::date::timestamp AT TIME ZONE 'Europe/Berlin' AS lower,
             ($1::date+1)::timestamp AT TIME ZONE 'Europe/Berlin' AS upper
         )
         INSERT INTO analytics.quality_service_checks
         SELECT service,minute,minute,true,false FROM times,
           generate_series(lower,upper - interval '1 minute',interval '1 minute') AS minute,
           unnest(ARRAY['collector','worker']) AS service ON CONFLICT DO NOTHING`,
          [dst],
        );
        await db.query(
          "INSERT INTO analytics.quality_site_policy VALUES($1,$2,$3,($4::date::timestamp AT TIME ZONE 'Europe/Berlin')-interval '1 minute',true)",
          [site.workspaceId, site.projectId, site.id, dst],
        );
        const closed = inputFor(dst, "Europe/Berlin");
        await ingest.enqueue(site, [{ ...event, id: randomUUID() }]);
        expect(
          (await report.readDataQuality(scopeOf(site), closed)).queue.pending,
        ).toBe(1);
        expect(
          (await report.readDataQuality(scopeOf(site), closed)).days[0],
        ).toMatchObject({
          expectedMinutes: 1500,
          status: "observed_zero",
          observedEvents: 0,
          acceptedEvents: 0,
          collectorMinutesChecked: 1500,
          workerMinutesChecked: 1500,
        });
        await db.query(
          `INSERT INTO analytics.quality_counts VALUES($1,$2,$3,($4::date::timestamp AT TIME ZONE 'Europe/Berlin'),
             'accepted',1,($4::date::timestamp AT TIME ZONE 'Europe/Berlin'))`,
          [site.workspaceId, site.projectId, site.id, dst],
        );
        expect(
          (await report.readDataQuality(scopeOf(site), closed)).days[0],
        ).toMatchObject({
          status: "partial",
          observedEvents: null,
          pendingEvents: 0,
          acceptedEvents: 1,
        });
        await db.query(
          "DELETE FROM analytics.quality_counts WHERE bucket=($1::date::timestamp AT TIME ZONE 'Europe/Berlin')",
          [dst],
        );
        await db.query(
          "DELETE FROM analytics.quality_service_checks WHERE service='worker' AND bucket=($1::date::timestamp AT TIME ZONE 'Europe/Berlin')",
          [dst],
        );
        expect(
          (await report.readDataQuality(scopeOf(site), closed)).days[0],
        ).toMatchObject({
          status: "unknown",
          observedEvents: null,
          workerMinutesChecked: 1499,
        });
        await db.query(
          "UPDATE analytics.quality_service_checks SET failure_seen=true WHERE service='collector' AND bucket=($1::date::timestamp AT TIME ZONE 'Europe/Berlin')",
          [dst],
        );
        expect(
          (await report.readDataQuality(scopeOf(site), closed)).days[0],
        ).toMatchObject({
          status: "partial",
          reasons: expect.arrayContaining(["COLLECTOR_PROBE_FAILED"]),
        });
      } finally {
        await Promise.all(
          stores.map(async (store) => {
            try {
              await store.close();
            } catch {
              /* Already stopped. */
            }
          }),
        );
        await db?.end();
        await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
        for (const role of roles)
          await admin.query(`DROP ROLE IF EXISTS "${role}"`);
        await admin.end();
      }
    }, 30_000);
  },
);
