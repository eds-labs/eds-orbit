import { createHash, randomUUID, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, it, expect } from "vitest";
import {
  createAnalyticsStore,
  migrateAnalyticsStore,
  maintainAnalyticsPartitions,
  type AnalyticsSite,
} from "./index.ts";

// Explicit opt-in; creates/drops only a new random local database and temporary login roles.
describe.skipIf(process.env.ORBIT_ANALYTICS_DB_TEST !== "1")(
  "separate analytics database",
  () => {
    it("durably deduplicates, survives restart, scopes RLS and quarantines invalid events", async () => {
      const base = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
      if (
        base.hostname !== "127.0.0.1" ||
        base.port !== "55432" ||
        !/^\/orbit_test_[a-z0-9_]+$/.test(base.pathname)
      )
        throw new Error("ISOLATED_LOCAL_TEST_DATABASE_REQUIRED");
      const suffix = randomBytes(6).toString("hex");
      const name = "orbit_analytics_test_" + suffix;
      const adminUrl = new URL(base);
      adminUrl.pathname = "/postgres";
      const admin = new Client({ connectionString: adminUrl.toString() });
      await admin.connect();
      const dbUrl = new URL(base);
      dbUrl.pathname = "/" + name;
      const roleUrls: string[] = [];
      const roles: string[] = [];
      const stores: ReturnType<typeof createAnalyticsStore>[] = [];
      let db: Client | undefined;
      try {
        await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
        db = new Client({ connectionString: dbUrl.toString() });
        await db.connect();
        const empty = createAnalyticsStore(dbUrl.toString());
        expect(await empty.health()).toBe(false);
        await empty.close();
        // Exercise the real append-only upgrade against a populated AP03 schema.
        const migrationDir = new URL("../migrations/", import.meta.url);
        const previous = (await readdir(migrationDir))
          .filter((file) => /^00[1-8]_[a-z_]+\.sql$/.test(file))
          .sort();
        await db.query(`CREATE TABLE public.orbit_analytics_migrations(
          version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
        for (const file of previous) {
          const sql = await readFile(new URL(file, migrationDir), "utf8");
          await db.query(sql);
          await db.query(
            "INSERT INTO public.orbit_analytics_migrations(version,checksum) VALUES($1,$2)",
            [file, createHash("sha256").update(sql).digest("hex")],
          );
        }
        const legacyScope = [randomUUID(), randomUUID(), randomUUID()];
        const legacyId = randomUUID();
        const legacyPayload = {
          id: legacyId,
          source: "browser",
          type: "pageview",
          url: "https://legacy.example.test/",
          occurredAt: new Date().toISOString(),
          campaign: { source: "legacy", name: "historic" },
        };
        await db.query(
          `INSERT INTO analytics.sites(workspace_id,project_id,site_id,tracking_id,allowed_origins,consent_required,enabled,retention_days,config_version,valid_until)
          VALUES($1,$2,$3,$4,ARRAY['https://legacy.example.test'],true,true,730,1,now()+interval '1 day')`,
          [...legacyScope, randomUUID()],
        );
        await db.query(
          "INSERT INTO analytics.events VALUES($1,$2,$3,$4,$5,now(),$6)",
          [...legacyScope, legacyId, legacyPayload.occurredAt, legacyPayload],
        );
        await migrateAnalyticsStore(dbUrl.toString());
        await migrateAnalyticsStore(dbUrl.toString());
        expect(
          (
            await db.query(
              "SELECT payload FROM analytics.events WHERE event_id=$1",
              [legacyId],
            )
          ).rows,
        ).toEqual([{ payload: legacyPayload }]);
        expect(
          (
            await db.query(
              "SELECT campaign_catalog,attribution_internal_hosts FROM analytics.sites WHERE site_id=$1",
              [legacyScope[2]],
            )
          ).rows,
        ).toEqual([{ campaign_catalog: [], attribution_internal_hosts: [] }]);
        const make = async (kind: string) => {
          const role =
            "analytics_test_" + kind + "_" + suffix + "_" + roles.length;
          roles.push(role);
          const password = randomBytes(24).toString("hex");
          await admin.query(
            `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
          );
          await admin.query(`GRANT orbit_analytics_${kind} TO "${role}"`);
          const url = new URL(dbUrl);
          url.username = role;
          url.password = password;
          roleUrls.push(url.toString());
          const store = createAnalyticsStore(url.toString());
          stores.push(store);
          return store;
        };
        const ingest = await make("ingest");
        let worker = await make("worker");
        const report = await make("report");
        expect(await ingest.health()).toBe(true);
        expect(await worker.health()).toBe(true);
        expect(await report.health()).toBe(true);
        const site: AnalyticsSite = {
          id: randomUUID(),
          workspaceId: randomUUID(),
          projectId: randomUUID(),
          trackingId: randomUUID(),
          allowedOrigins: ["https://example.test"],
          consentRequired: true,
          enabled: true,
          retentionDays: 1,
          configVersion: 1,
          validUntil: new Date(Date.now() + 3600000),
        };
        const other = {
          ...site,
          id: randomUUID(),
          workspaceId: randomUUID(),
          projectId: randomUUID(),
          trackingId: randomUUID(),
        };
        for (const s of [site, other])
          await db.query(
            "INSERT INTO analytics.sites(workspace_id,project_id,site_id,tracking_id,allowed_origins,consent_required,enabled,retention_days,config_version,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            [
              s.workspaceId,
              s.projectId,
              s.id,
              s.trackingId,
              s.allowedOrigins,
              s.consentRequired,
              s.enabled,
              s.retentionDays,
              s.configVersion,
              s.validUntil,
            ],
          );
        const unscoped = new Client({ connectionString: roleUrls[2] });
        await unscoped.connect();
        try {
          expect(
            (await unscoped.query("SELECT * FROM analytics.events")).rowCount,
          ).toBe(0);
        } finally {
          await unscoped.end();
        }
        const scope = {
          workspaceId: site.workspaceId,
          projectId: site.projectId,
          siteId: site.id,
        };
        const event = {
          id: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: "pageview" as const,
          url: "https://example.test/",
        };
        expect(await ingest.lookupSite(site.trackingId)).toMatchObject({
          id: site.id,
        });
        // An actual Fastify HTTP request reaches the separate DB; Core is never constructed.
        const { buildCollector } =
          await import("../../../apps/analytics-collector/src/server.ts");
        const collector = await buildCollector({ store: ingest });
        try {
          const request = {
            method: "POST" as const,
            url: "/v1/events",
            headers: { origin: "https://example.test" },
            payload: {
              trackingId: site.trackingId,
              consent: true,
              events: [
                {
                  id: event.id,
                  type: event.type,
                  timestamp: event.occurredAt,
                  url: event.url + "?token=private#secret",
                },
              ],
            },
          };
          expect((await collector.inject(request)).statusCode).toBe(202);
          expect((await collector.inject(request)).statusCode).toBe(202);
          expect(
            (
              await db.query(
                "SELECT payload FROM analytics.inbox WHERE event_id=$1",
                [event.id],
              )
            ).rows,
          ).toEqual([{ payload: { ...event, source: "browser" } }]);
        } finally {
          await collector.close();
        }
        expect(await ingest.enqueue(site, [event, event])).toEqual({
          accepted: 0,
          duplicates: 2,
        });
        expect(await ingest.enqueue(other, [event])).toEqual({
          accepted: 1,
          duplicates: 0,
        });
        // Closing/reopening ingestion connections never loses committed pending records.
        await ingest.close();
        stores.splice(stores.indexOf(ingest), 1);
        expect(await worker.processPending()).toEqual({
          processed: 2,
          failed: 0,
        });
        expect(await worker.processPending()).toEqual({
          processed: 0,
          failed: 0,
        });
        const scopedRows = await report.scoped(scope, (c) =>
          c.query("SELECT * FROM analytics.events"),
        );
        expect(scopedRows.rowCount).toBe(1);
        expect(scopedRows.rows[0].workspace_id).toBe(site.workspaceId);
        await expect(
          worker.scoped(scope, (c) =>
            c.query(
              "INSERT INTO analytics.events VALUES($1,$2,$3,$4,now(),now(),$5)",
              [
                other.workspaceId,
                other.projectId,
                other.id,
                randomUUID(),
                event,
              ],
            ),
          ),
        ).rejects.toThrow(/row-level security/);
        expect(
          (
            await report.scoped({ ...scope, siteId: other.id }, (c) =>
              c.query("SELECT * FROM analytics.events"),
            )
          ).rowCount,
        ).toBe(0);
        await expect(
          report.scoped(scope, (c) =>
            c.query(
              "INSERT INTO analytics.events SELECT * FROM analytics.events",
            ),
          ),
        ).rejects.toThrow();
        const fresh = await make("ingest");
        expect(await fresh.enqueue(site, [event])).toEqual({
          accepted: 0,
          duplicates: 1,
        });
        const pending = { ...event, id: randomUUID() };
        await fresh.enqueue(site, [pending]);
        await db.query(
          "UPDATE analytics.inbox SET lease_until=now()-interval '1 second',lease_token=$1 WHERE event_id=$2",
          [randomUUID(), pending.id],
        );
        await worker.close();
        stores.splice(stores.indexOf(worker), 1);
        worker = await make("worker");
        expect(await worker.processPending()).toEqual({
          processed: 1,
          failed: 0,
        });
        const retry = { ...event, id: randomUUID() };
        await fresh.enqueue(site, [retry]);
        await db.query(
          `CREATE FUNCTION analytics.test_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$`,
        );
        await db.query(
          "CREATE TRIGGER test_failure BEFORE INSERT ON analytics.events FOR EACH ROW EXECUTE FUNCTION analytics.test_failure()",
        );
        expect(await worker.processPending()).toEqual({
          processed: 0,
          failed: 1,
        });
        expect(
          (
            await db.query(
              "SELECT state,attempts FROM analytics.inbox WHERE event_id=$1",
              [retry.id],
            )
          ).rows[0],
        ).toEqual({ state: "pending", attempts: 1 });
        await db.query("DROP TRIGGER test_failure ON analytics.events");
        await db.query("DROP FUNCTION analytics.test_failure()");
        await db.query(
          "UPDATE analytics.inbox SET available_at=now() WHERE event_id=$1",
          [retry.id],
        );
        expect(await worker.processPending()).toEqual({
          processed: 1,
          failed: 0,
        });
        const bad = { ...event, id: randomUUID() };
        await fresh.enqueue(site, [bad]);
        await db.query(
          'UPDATE analytics.inbox SET payload=payload || \'{"ip":"secret"}\'::jsonb WHERE event_id=$1',
          [bad.id],
        );
        expect(await worker.processPending()).toEqual({
          processed: 0,
          failed: 1,
        });
        expect(
          (
            await db.query(
              "SELECT state FROM analytics.inbox WHERE event_id=$1",
              [bad.id],
            )
          ).rows[0].state,
        ).toBe("quarantined");
        const mismatch = { ...event, id: randomUUID() };
        await fresh.enqueue(site, [mismatch]);
        await db.query(
          "UPDATE analytics.inbox SET payload=jsonb_set(payload,'{id}',to_jsonb($1::text)) WHERE event_id=$2",
          [randomUUID(), mismatch.id],
        );
        expect(await worker.processPending()).toEqual({
          processed: 0,
          failed: 1,
        });
        expect(
          (
            await db.query(
              "SELECT state FROM analytics.inbox WHERE event_id=$1",
              [mismatch.id],
            )
          ).rows[0].state,
        ).toBe("quarantined");
        await db.query(
          "UPDATE analytics.events SET received_at=now()-interval '2 days' WHERE site_id=$1",
          [site.id],
        );
        await worker.retain(scope);
        expect(
          (
            await report.scoped(scope, (c) =>
              c.query("SELECT * FROM analytics.events"),
            )
          ).rowCount,
        ).toBe(0);
        expect(await fresh.enqueue(site, [event])).toEqual({
          accepted: 0,
          duplicates: 1,
        });
        await db.query(
          "UPDATE analytics.sites SET enabled=false WHERE site_id=$1",
          [site.id],
        );
        await expect(
          fresh.enqueue(site, [{ ...event, id: randomUUID() }]),
        ).rejects.toThrow("ANALYTICS_SITE_UNAVAILABLE");
        expect(await fresh.lookupSite(site.trackingId)).toBeNull();
        // Independent management role, idempotent convergence, project list, credential isolation.
        const provision = await make("provision");
        const managed = {
          ...site,
          id: randomUUID(),
          trackingId: randomUUID(),
          configVersion: 3,
          name: "Native Pilot",
          kind: "website" as const,
          timezone: "Europe/Berlin",
        };
        await provision.provisionSite(managed, 0, "ab".repeat(32));
        await provision.provisionSite(managed, 0);
        expect(
          (
            await provision.listSites({
              workspaceId: site.workspaceId,
              projectId: site.projectId,
            })
          ).length,
        ).toBe(2);
        expect(
          (
            await provision.listSites({
              workspaceId: other.workspaceId,
              projectId: site.projectId,
            })
          ).length,
        ).toBe(0);
        await expect(
          provision.provisionSite({ ...managed, name: "changed" }, 3),
        ).rejects.toThrow("ANALYTICS_CONFIG_CONFLICT");
        await provision.provisionSite(
          { ...managed, configVersion: 5, name: "Updated" },
          3,
        );
        await expect(
          provision.provisionSite({ ...managed, configVersion: 4 }, 5),
        ).rejects.toThrow("ANALYTICS_CONFIG_CONFLICT");
        const mscope = {
          workspaceId: managed.workspaceId,
          projectId: managed.projectId,
          siteId: managed.id,
        };
        const hash = "ab".repeat(32);
        await provision.rotateServerCredential(mscope, hash, 5);
        expect(
          (await fresh.authenticateServer(managed.trackingId, hash))?.id,
        ).toBe(managed.id);
        expect(
          await fresh.authenticateServer(other.trackingId, hash),
        ).toBeNull();
        await expect(
          report.scoped(mscope, (c) =>
            c.query("SELECT * FROM analytics.server_credentials"),
          ),
        ).rejects.toThrow();
        await provision.rotateServerCredential(mscope, null, 5);
        expect(
          await fresh.authenticateServer(managed.trackingId, hash),
        ).toBeNull();
        expect((await worker.metrics()).quarantined).toBe(2);
        // Every newly modeled fact remains scoped and participates in retention.
        const ids = [site.workspaceId, site.projectId, site.id];
        await db.query(
          "INSERT INTO analytics.visitors VALUES($1,$2,$3,$4,now()-interval '3 days',now()-interval '2 days')",
          [...ids, randomUUID()],
        );
        await db.query(
          "INSERT INTO analytics.sessions VALUES($1,$2,$3,$4,NULL,now()-interval '3 days',now()-interval '2 days','/','/',1,1)",
          [...ids, randomUUID()],
        );
        await db.query(
          "INSERT INTO analytics.campaigns VALUES($1,$2,$3,'winter','newsletter','email','Winter',now()-interval '2 days')",
          ids,
        );
        const goal = randomUUID();
        await db.query(
          "INSERT INTO analytics.goals VALUES($1,$2,$3,$4,'Signup','event','signup',true,1)",
          [...ids, goal],
        );
        await db.query(
          "INSERT INTO analytics.conversions VALUES($1,$2,$3,$4,$5,now()-interval '2 days',100,'EUR','server')",
          [...ids, randomUUID(), goal],
        );
        await db.query(
          "INSERT INTO analytics.aggregates(workspace_id,project_id,site_id,period_start,granularity,watermark) VALUES($1,$2,$3,now()-interval '2 days','hour',now()),($1,$2,$3,now()-interval '2 days','day',now())",
          ids,
        );
        await db.query(
          "INSERT INTO analytics.import_checkpoints VALUES($1,$2,$3,'matomo','pages','{}',now()-interval '2 days','done')",
          ids,
        );
        for (const table of [
          "visitors",
          "sessions",
          "campaigns",
          "goals",
          "conversions",
          "aggregates",
          "import_checkpoints",
        ]) {
          expect(
            (
              await report.scoped(scope, (c) =>
                c.query(`SELECT * FROM analytics.${table}`),
              )
            ).rowCount,
          ).toBeGreaterThan(0);
          expect(
            (
              await report.scoped({ ...scope, siteId: other.id }, (c) =>
                c.query(`SELECT * FROM analytics.${table}`),
              )
            ).rowCount,
          ).toBe(0);
          expect(
            (
              await db.query(
                "SELECT relrowsecurity AND relforcerowsecurity secure FROM pg_class WHERE oid=$1::regclass",
                ["analytics." + table],
              )
            ).rows[0].secure,
          ).toBe(true);
        }
        // Bounded retention includes disabled sites and continues until fully drained.
        await db.query(
          "UPDATE analytics.sites SET retention_checked_at='-infinity' WHERE site_id=$1",
          [site.id],
        );
        await db.query(
          "UPDATE analytics.inbox SET received_at=now()-interval '2 days' WHERE site_id=$1",
          [site.id],
        );
        const r1 = await worker.runRetention(100, 1);
        expect(r1.deleted).toBeGreaterThan(0);
        await worker.runRetention(100, 1);
        await worker.runRetention(100, 1);
        expect(
          (
            await db.query("SELECT 1 FROM analytics.inbox WHERE site_id=$1", [
              site.id,
            ])
          ).rowCount,
        ).toBe(0);
        for (const table of [
          "visitors",
          "sessions",
          "campaigns",
          "conversions",
          "aggregates",
          "import_checkpoints",
        ])
          expect(
            (
              await report.scoped(scope, (c) =>
                c.query(
                  `SELECT * FROM analytics.${table}${table === "aggregates" ? " WHERE period_start<now()-interval '1 day'" : ""}`,
                ),
              )
            ).rowCount,
          ).toBe(0);

        // A default-partition backlog never disappears from parent reads between calls.
        const month = "2040-01";
        for (let i = 0; i < 3; i++)
          await db.query(
            "INSERT INTO analytics.events VALUES($1,$2,$3,$4,'2040-01-02',now(),$5)",
            [other.workspaceId, other.projectId, other.id, randomUUID(), event],
          );
        const before = (
          await db.query(
            "SELECT count(*)::integer n FROM analytics.events WHERE occurred_at>='2040-01-01'",
          )
        ).rows[0].n;
        expect(
          await maintainAnalyticsPartitions(dbUrl.toString(), {
            month,
            batchSize: 1,
          }),
        ).toMatchObject({
          moved: 0,
          attached: false,
          requiresMaintenanceWindow: true,
        });
        expect(
          (
            await db.query(
              "SELECT count(*)::integer n FROM analytics.events WHERE occurred_at>='2040-01-01'",
            )
          ).rows[0].n,
        ).toBe(before);
        expect(
          await maintainAnalyticsPartitions(dbUrl.toString(), {
            month,
            batchSize: 10,
          }),
        ).toEqual({ moved: 3, attached: true });
        expect(
          (
            await db.query(
              "SELECT count(*)::integer n FROM analytics.events WHERE occurred_at>='2040-01-01'",
            )
          ).rows[0].n,
        ).toBe(before);
        expect(
          await maintainAnalyticsPartitions(dbUrl.toString(), {
            month,
            batchSize: 10,
          }),
        ).toEqual({ moved: 0, attached: true });
        const checksum = (
          await db.query(
            "SELECT checksum FROM public.orbit_analytics_migrations WHERE version=$1",
            ["001_core.sql"],
          )
        ).rows[0].checksum;
        await db.query(
          "UPDATE public.orbit_analytics_migrations SET checksum=$1 WHERE version=$2",
          ["invalid", "001_core.sql"],
        );
        await expect(migrateAnalyticsStore(dbUrl.toString())).rejects.toThrow(
          "ANALYTICS_MIGRATION_CHECKSUM_MISMATCH",
        );
        await db.query(
          "UPDATE public.orbit_analytics_migrations SET checksum=$1 WHERE version=$2",
          [checksum, "001_core.sql"],
        );
        // A refresh deadline never stops capture during a Core outage; only explicit revocation does.
        await db.query(
          "UPDATE analytics.sites SET valid_until=now()-interval '2 days' WHERE site_id=$1",
          [managed.id],
        );
        const stale = await fresh.lookupSite(managed.trackingId);
        expect(stale?.id).toBe(managed.id);
        expect(
          await fresh.enqueue(stale!, [{ ...event, id: randomUUID() }]),
        ).toEqual({ accepted: 1, duplicates: 0 });
        expect((await worker.metrics()).expiredSites).toBeGreaterThan(0);
        await provision.rotateServerCredential(mscope, "ab".repeat(32), 5);
        expect(
          (await fresh.authenticateServer(managed.trackingId, "ab".repeat(32)))
            ?.id,
        ).toBe(managed.id);
        expect(
          (
            await provision.suspendProject({
              workspaceId: managed.workspaceId,
              projectId: managed.projectId,
            })
          ).suspended,
        ).toBe(2);
        expect(await fresh.lookupSite(managed.trackingId)).toBeNull();
        expect(
          await fresh.authenticateServer(managed.trackingId, "ab".repeat(32)),
        ).toBeNull();
        await expect(
          fresh.enqueue(stale!, [{ ...event, id: randomUUID() }]),
        ).rejects.toThrow("ANALYTICS_SITE_UNAVAILABLE");
        expect((await fresh.lookupSite(other.trackingId))?.id).toBe(other.id);
        const suspended = await provision.getSite(mscope);
        await provision.provisionSite(
          { ...suspended!, validUntil: new Date(Date.now() + 900000) },
          5,
          "ab".repeat(32),
        );
        expect((await fresh.lookupSite(managed.trackingId))?.suspended).toBe(
          false,
        );
        const currentManaged = await provision.getSite(mscope);
        await provision.provisionSite(
          { ...currentManaged!, configVersion: 6 },
          5,
          "cd".repeat(32),
        );
        expect(
          await fresh.authenticateServer(managed.trackingId, hash),
        ).toBeNull();
        expect(
          (await fresh.authenticateServer(managed.trackingId, "cd".repeat(32)))
            ?.configVersion,
        ).toBe(6);
        // A credential-write failure rolls back configuration and lease renewal as one transaction.
        await db.query(
          "CREATE FUNCTION analytics.test_credential_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic credential failure'; END $$",
        );
        await db.query(
          "CREATE TRIGGER test_credential_failure BEFORE INSERT OR UPDATE ON analytics.server_credentials FOR EACH ROW EXECUTE FUNCTION analytics.test_credential_failure()",
        );
        await expect(
          provision.provisionSite(
            { ...currentManaged!, configVersion: 7 },
            6,
            "ef".repeat(32),
          ),
        ).rejects.toThrow();
        expect((await provision.getSite(mscope))?.configVersion).toBe(6);
        expect(
          (await fresh.authenticateServer(managed.trackingId, "cd".repeat(32)))
            ?.configVersion,
        ).toBe(6);
        await db.query(
          "DROP TRIGGER test_credential_failure ON analytics.server_credentials",
        );
        await db.query("DROP FUNCTION analytics.test_credential_failure()");
        expect(
          (
            await db.query(
              "SELECT count(*)::integer n FROM public.orbit_analytics_migrations",
            )
          ).rows[0].n,
        ).toBe(9);
      } finally {
        await Promise.all(stores.map((s) => s.close()));
        await db?.end();
        await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
        for (const role of [...new Set(roles)])
          await admin.query(`DROP ROLE IF EXISTS "${role}"`);
        await admin.end();
      }
    }, 30000);
  },
);
