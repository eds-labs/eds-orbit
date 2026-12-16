import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { describe, it, expect } from "vitest";
import { createAnalyticsStore, type AnalyticsSite } from "./index.ts";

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
        await db.query(
          readFileSync(
            new URL("../migrations/001_core.sql", import.meta.url),
            "utf8",
          ),
        );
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
            "INSERT INTO analytics.sites VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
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
          ).toEqual([{ payload: event }]);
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
