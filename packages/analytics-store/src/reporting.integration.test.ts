import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import {
  createAnalyticsStore,
  migrateAnalyticsStore,
  comparisonPeriod,
  reportInputSchema,
  type AnalyticsScope,
  type SanitizedEvent,
} from "./index.ts";
const enabled = process.env.ORBIT_ANALYTICS_DB_TEST === "1";
describe.skipIf(!enabled)(
  "native SQL reports and late-event aggregates",
  () => {
    let admin: Client,
      db: Client,
      report: ReturnType<typeof createAnalyticsStore>,
      worker: ReturnType<typeof createAnalyticsStore>,
      provision: ReturnType<typeof createAnalyticsStore>;
    let scope: AnalyticsScope;
    const suffix = randomBytes(6).toString("hex"),
      name = "orbit_analytics_test_" + suffix;
    const roles: string[] = [];
    beforeAll(async () => {
      const base = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
      if (
        base.hostname !== "127.0.0.1" ||
        base.port !== "55432" ||
        !/^\/orbit_test_[a-z0-9_]+$/.test(base.pathname)
      )
        throw new Error("ISOLATED_LOCAL_TEST_DATABASE_REQUIRED");
      const adminUrl = new URL(base);
      adminUrl.pathname = "/postgres";
      admin = new Client({ connectionString: adminUrl.toString() });
      await admin.connect();
      await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
      const databaseUrl = new URL(base);
      databaseUrl.pathname = "/" + name;
      await migrateAnalyticsStore(databaseUrl.toString());
      db = new Client({ connectionString: databaseUrl.toString() });
      await db.connect();
      const make = async (kind: string) => {
        const role = "analytics_reporttest_" + kind + "_" + suffix;
        roles.push(role);
        const password = randomBytes(24).toString("hex");
        await admin.query(
          `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
        );
        await admin.query(`GRANT orbit_analytics_${kind} TO "${role}"`);
        const url = new URL(databaseUrl);
        url.username = role;
        url.password = password;
        return createAnalyticsStore(url.toString());
      };
      report = await make("report");
      worker = await make("worker");
      provision = await make("provision");
    });
    afterAll(async () => {
      await Promise.all([report?.close(), worker?.close(), provision?.close()]);
      await db?.end();
      if (admin) {
        await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
        for (const role of roles)
          await admin.query(`DROP ROLE IF EXISTS "${role}"`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      scope = {
        workspaceId: randomUUID(),
        projectId: randomUUID(),
        siteId: randomUUID(),
      };
      await provision.provisionSite(
        {
          id: scope.siteId,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          trackingId: randomUUID(),
          allowedOrigins: ["https://example.test"],
          consentRequired: true,
          enabled: true,
          retentionDays: 730,
          configVersion: 1,
          validUntil: new Date(Date.now() + 900000),
          timezone: "Europe/Berlin",
        },
        0,
      );
    });
    async function seed(events: SanitizedEvent[]) {
      for (const e of events)
        await db.query(
          "INSERT INTO analytics.events VALUES($1,$2,$3,$4,$5,now(),$6) ON CONFLICT DO NOTHING",
          [
            scope.workspaceId,
            scope.projectId,
            scope.siteId,
            e.id,
            e.occurredAt,
            e,
          ],
        );
    }
    const makeEvent = (
      occurredAt: string,
      extra: Partial<SanitizedEvent> = {},
    ): SanitizedEvent => ({
      id: randomUUID(),
      occurredAt,
      type: "pageview",
      url: "https://example.test/",
      source: "browser",
      ...extra,
    });
    const range = { startDate: "2024-03-31", endDate: "2024-03-31" };
    async function fixture() {
      const a = randomUUID(),
        b = randomUUID(),
        c = randomUUID(),
        visitor = randomUUID();
      const events = [
        makeEvent("2024-03-30T23:30:00Z", {
          sessionId: a,
          visitorId: visitor,
          referrer: "https://www.google.de/",
          campaign: { source: "google", medium: "organic", name: "spring" },
          device: { kind: "mobile", browser: "chrome", os: "android" },
        }),
        makeEvent("2024-03-31T00:30:00Z", {
          sessionId: a,
          visitorId: visitor,
          url: "https://example.test/pricing",
          device: { kind: "mobile", browser: "chrome", os: "android" },
        }),
        makeEvent("2024-03-31T01:30:00Z", {
          sessionId: a,
          visitorId: visitor,
          type: "event",
          name: "signup",
          url: "https://example.test/pricing",
          device: { kind: "mobile", browser: "chrome", os: "android" },
        }),
        makeEvent("2024-03-31T21:59:00Z", {
          sessionId: b,
          visitorId: visitor,
          referrer: "https://m.facebook.com/",
          device: { kind: "desktop", browser: "firefox", os: "linux" },
        }),
        makeEvent("2024-03-31T22:00:00Z", {
          sessionId: c,
          visitorId: visitor,
          url: "https://example.test/next",
        }),
      ];
      await seed(events);
      return { events, a, b, c, visitor };
    }
    it("computes exact identities/duration/bounce, timezone DST bounds, acquisition and pagination", async () => {
      await fixture();
      const r = await report.readReport(scope, {
        ...range,
        dimension: "page",
        limit: 1,
      });
      expect(r.metrics).toMatchObject({
        pageviews: 3,
        events: 1,
        sessions: 2,
        visitors: 1,
        averageDurationSeconds: 3600,
        bounceRate: 0.5,
        conversions: null,
      });
      expect(r.totalRows).toBe(2);
      expect(r.rows).toHaveLength(1);
      expect(r.period.start).toBe("2024-03-30T23:00:00.000Z");
      expect(r.period.end).toBe("2024-03-31T22:00:00.000Z");
      const organic = await report.readReport(scope, {
        ...range,
        filters: { source: "organic_search" },
      });
      expect(organic.metrics).toMatchObject({
        pageviews: 2,
        events: 1,
        sessions: 1,
        averageDurationSeconds: 7200,
        bounceRate: 0,
      });
      expect(
        (
          await report.readReport(scope, {
            ...range,
            dimension: "searchEngine",
          })
        ).rows.map((x) => x.key),
      ).toEqual(["google"]);
      expect(
        (
          await report.readReport(scope, { ...range, dimension: "social" })
        ).rows.map((x) => x.key),
      ).toEqual(["facebook"]);
      expect(
        (
          await report.readReport(scope, {
            ...range,
            dimension: "campaign",
            filters: { campaign: "spring" },
          })
        ).metrics.pageviews,
      ).toBe(2);
      expect(
        (
          await report.readReport(scope, { ...range, dimension: "device" })
        ).rows.map((x) => x.key),
      ).toEqual(["mobile", "desktop"]);
      expect(
        (await report.readReport(scope, { ...range, dimension: "entry" })).rows,
      ).toMatchObject([{ key: "https://example.test/", sessions: 2 }]);
      expect(
        (await report.readReport(scope, { ...range, dimension: "exit" }))
          .totalRows,
      ).toBe(2);
      expect(
        (await report.readReport(scope, { ...range, dimension: "event" })).rows,
      ).toMatchObject([{ key: "signup", events: 1 }]);
      expect(
        (
          await report.readReport(scope, {
            ...range,
            dimension: "page",
            offset: 100,
          })
        ).totalRows,
      ).toBe(2);
    });
    it("never sums daily visitors, marks identity coverage null, missing geography and empty periods", async () => {
      await fixture();
      const r = await report.readReport(scope, {
        ...range,
        endDate: "2024-04-01",
        dimension: "date",
      });
      expect(r.metrics.visitors).toBe(1);
      expect(r.rows.map((x) => x.visitors)).toEqual([1, 1]);
      await seed([makeEvent("2024-03-31T23:00:00Z")]);
      const mixed = await report.readReport(scope, {
        ...range,
        endDate: "2024-04-01",
      });
      expect(mixed.metrics.sessions).toBeNull();
      expect(mixed.metrics.visitors).toBeNull();
      expect(mixed.metrics.identifiedVisitors).toBe(1);
      expect(mixed.quality.reasons).toContain("VISITOR_IDENTIFIERS_INCOMPLETE");
      const geo = await report.readReport(scope, {
        ...range,
        dimension: "country",
      });
      expect(geo.rows).toEqual([]);
      expect(geo.quality.reasons).toContain("GEOGRAPHY_UNAVAILABLE");
      const empty = await report.readReport(scope, {
        startDate: "2024-04-02",
        endDate: "2024-04-03",
      });
      expect(empty.metrics).toMatchObject({
        pageviews: 0,
        sessions: null,
        visitors: null,
        bounceRate: null,
      });
      expect(empty.quality.missingDays).toEqual(["2024-04-02", "2024-04-03"]);
      expect(empty.quality.status).toBe("empty");
    });
    it("rebuilds hour/day aggregates and identities idempotently and corrects late events", async () => {
      const f = await fixture();
      await worker.rebuildAggregates(scope, "2024-03-31", "2024-04-01");
      const read = () =>
        worker.scoped(scope, (c) =>
          c.query(
            "SELECT * FROM analytics.aggregates ORDER BY period_start,granularity",
          ),
        );
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.campaigns"),
          )
        ).rowCount,
      ).toBe(1);
      const first = (await read()).rows;
      await worker.rebuildAggregates(scope, "2024-03-31", "2024-04-01");
      expect((await read()).rows).toEqual(first);
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.sessions"),
          )
        ).rowCount,
      ).toBe(3);
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.visitors"),
          )
        ).rowCount,
      ).toBe(1);
      const late = makeEvent("2024-03-30T23:00:00Z", {
        sessionId: f.a,
        visitorId: f.visitor,
        url: "https://example.test/landing",
        referrer: "https://www.bing.com/",
      });
      await seed([late, late]);
      await worker.rebuildAggregates(scope, "2024-03-31", "2024-04-01");
      const r = await report.readReport(scope, range);
      expect(r.metrics).toMatchObject({
        pageviews: 4,
        sessions: 2,
        visitors: 1,
        averageDurationSeconds: 4500,
      });
      expect(
        (
          await report.readReport(scope, {
            ...range,
            dimension: "searchEngine",
          })
        ).rows.map((x) => x.key),
      ).toEqual(["bing"]);
      const daily = (
        await worker.scoped(scope, (c) =>
          c.query(
            "SELECT pageviews,unique_visitors,complete FROM analytics.aggregates WHERE granularity='day' ORDER BY period_start",
          ),
        )
      ).rows;
      expect(daily).toEqual([
        { pageviews: "4", unique_visitors: "1", complete: false },
        { pageviews: "1", unique_visitors: "1", complete: false },
      ]);
    });
    it("handles leap comparisons, fall DST, exact filters and cross-site denial", async () => {
      await seed([
        makeEvent("2024-02-29T12:00:00Z"),
        makeEvent("2023-02-28T12:00:00Z"),
      ]);
      const leap = await report.readReport(scope, {
        startDate: "2024-02-29",
        endDate: "2024-02-29",
        comparison: "year",
      });
      expect(leap.comparison).toMatchObject({
        startDate: "2023-02-28",
        endDate: "2023-02-28",
        metrics: { pageviews: 1 },
      });
      expect(leap.comparison?.quality).toBeDefined();
      const fall = await report.readReport(scope, {
        startDate: "2024-10-27",
        endDate: "2024-10-27",
      });
      expect(
        (+new Date(fall.period.end) - +new Date(fall.period.start)) / 3600000,
      ).toBe(25);
      expect(comparisonPeriod({ ...range, comparison: "previous" })).toEqual({
        startDate: "2024-03-30",
        endDate: "2024-03-30",
      });
      expect(
        reportInputSchema.safeParse({
          startDate: "2024-02-30",
          endDate: "2024-03-01",
        }).success,
      ).toBe(false);
      expect(
        reportInputSchema.safeParse({
          startDate: "2023-01-01",
          endDate: "2024-01-02",
        }).success,
      ).toBe(false);
      await expect(
        report.readReport({ ...scope, siteId: randomUUID() }, range),
      ).rejects.toThrow("ANALYTICS_SITE_NOT_FOUND");
      expect(
        (
          await report.readReport(scope, {
            startDate: "2024-02-29",
            endDate: "2024-02-29",
            filters: { page: "' OR 1=1 --" },
          })
        ).metrics.pageviews,
      ).toBe(0);
    });
    it("serves trusted coarse geography with explicit unknown coverage and rejects browser geography", async () => {
      const a = makeEvent("2024-03-31T12:00:00Z", {
        source: "server",
        geography: { country: "DE", region: "DE-BW", source: "server" },
      });
      await seed([a, makeEvent("2024-03-31T13:00:00Z")]);
      const country = await report.readReport(scope, {
        ...range,
        dimension: "country",
      });
      expect(country.rows.map((r) => r.key).sort()).toEqual(["DE", "unknown"]);
      expect(country.quality.reasons).toContain("GEOGRAPHY_PARTIAL");
      expect(country.quality.coverage.countryIdentifiedEvents).toBe(1);
      const region = await report.readReport(scope, {
        ...range,
        dimension: "region",
        filters: { country: "DE" },
      });
      expect(region.rows).toMatchObject([{ key: "DE-BW", pageviews: 1 }]);
      const { sanitizedEventSchema } = await import("./index.ts");
      expect(
        sanitizedEventSchema.safeParse({ ...a, source: "browser" }).success,
      ).toBe(false);
      expect(
        sanitizedEventSchema.safeParse({
          ...a,
          geography: { country: "DE", region: "US-CA", source: "server" },
        }).success,
      ).toBe(false);
    });
    it("never counts event-only sessions as bounces and labels endpoint pageviews honestly", async () => {
      const visitor = randomUUID(),
        session = randomUUID();
      await seed([
        makeEvent("2024-03-31T12:00:00Z", {
          sessionId: session,
          visitorId: visitor,
        }),
        makeEvent("2024-03-31T12:01:00Z", {
          sessionId: session,
          visitorId: visitor,
        }),
        makeEvent("2024-03-31T13:00:00Z", {
          type: "event",
          name: "backend",
          sessionId: randomUUID(),
          visitorId: visitor,
        }),
      ]);
      const entry = await report.readReport(scope, {
        ...range,
        dimension: "entry",
      });
      expect(entry.rows).toMatchObject([{ pageviews: 2, sessions: 1 }]);
      expect(entry.metrics.sessions).toBe(2);
      expect(entry.metrics.bounceRate).toBe(0);
    });
    it("keeps raw events durable during derived failure and retries dirty markers without inbox records", async () => {
      const { sanitizedEventSchema } = await import("./index.ts");
      const e = sanitizedEventSchema.parse(
        makeEvent(new Date().toISOString(), {
          id: randomUUID().toUpperCase(),
          sessionId: randomUUID().toUpperCase(),
          visitorId: randomUUID().toUpperCase(),
        }),
      );
      expect(e.id).toBe(e.id.toLowerCase());
      expect(e.sessionId).toBe(e.sessionId!.toLowerCase());
      await db.query(
        "INSERT INTO analytics.dedupe(workspace_id,project_id,site_id,event_id) VALUES($1,$2,$3,$4)",
        [scope.workspaceId, scope.projectId, scope.siteId, e.id],
      );
      await db.query(
        "INSERT INTO analytics.inbox(workspace_id,project_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)",
        [scope.workspaceId, scope.projectId, scope.siteId, e.id, e],
      );
      await db.query(
        "CREATE FUNCTION analytics.fail_derived() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic derived failure'; END $$",
      );
      await db.query(
        "CREATE TRIGGER fail_derived BEFORE INSERT ON analytics.aggregates FOR EACH ROW EXECUTE FUNCTION analytics.fail_derived()",
      );
      expect(await worker.processBatch(scope)).toEqual({
        processed: 1,
        failed: 0,
      });
      expect((await report.readRealtime(scope)).metrics.pageviews).toBe(1);
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.inbox"),
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.derived_dirty"),
          )
        ).rowCount,
      ).toBe(3);
      await db.query("DROP TRIGGER fail_derived ON analytics.aggregates");
      await db.query("DROP FUNCTION analytics.fail_derived()");
      await db.query("UPDATE analytics.derived_dirty SET available_at=now()");
      expect(await worker.processPending()).toEqual({
        processed: 0,
        failed: 0,
      });
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.derived_dirty"),
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.aggregates"),
          )
        ).rowCount,
      ).toBe(2);
    });
    it("recomputes pending days in the current timezone and keeps non-hour-offset hourly buckets whole", async () => {
      const primary = makeEvent("2024-01-01T22:30:00Z");
      await seed([
        primary,
        makeEvent("2024-01-01T18:05:00Z"),
        makeEvent("2024-01-01T18:20:00Z"),
      ]);
      const { stageDerived } = await import("./aggregation.ts");
      await worker.scoped(scope, (c) => stageDerived(c, scope, primary));
      const site = (await provision.getSite(scope))!;
      await provision.provisionSite(
        { ...site, timezone: "Asia/Kathmandu", configVersion: 2 },
        1,
      );
      await worker.processPending();
      const day = (
        await worker.scoped(scope, (c) =>
          c.query(
            "SELECT period_start,pageviews,timezone FROM analytics.aggregates WHERE granularity='day'",
          ),
        )
      ).rows;
      expect(day).toEqual([
        {
          period_start: new Date("2024-01-01T18:15:00Z"),
          pageviews: "2",
          timezone: "Asia/Kathmandu",
        },
      ]);
      const hour = (
        await worker.scoped(scope, (c) =>
          c.query(
            "SELECT pageviews FROM analytics.aggregates WHERE granularity='hour' AND period_start='2024-01-01T18:00:00Z'",
          ),
        )
      ).rows[0];
      expect(hour.pageviews).toBe("2");
      expect(
        (
          await report.readReport(scope, {
            startDate: "2024-01-02",
            endDate: "2024-01-02",
          })
        ).metrics.pageviews,
      ).toBe(2);
    });
    it("persists page-only session endpoints and includes outbound interactions in event reports", async () => {
      const sessionId = randomUUID();
      await seed([
        makeEvent("2024-03-31T12:00:00Z", {
          type: "event",
          name: "start",
          url: "https://example.test/background",
          sessionId,
        }),
        makeEvent("2024-03-31T12:01:00Z", {
          url: "https://example.test/page",
          sessionId,
        }),
        makeEvent("2024-03-31T12:02:00Z", {
          type: "outbound",
          name: "external.test",
          url: "https://example.test/page",
          sessionId,
        }),
      ]);
      await worker.rebuildAggregates(scope, "2024-03-31", "2024-03-31");
      const row = (
        await worker.scoped(scope, (c) =>
          c.query("SELECT entry_url,exit_url FROM analytics.sessions"),
        )
      ).rows[0];
      expect(row).toEqual({
        entry_url: "https://example.test/page",
        exit_url: "https://example.test/page",
      });
      const r = await report.readReport(scope, {
        ...range,
        dimension: "event",
      });
      expect(r.metrics.events).toBe(2);
      expect(r.rows.map((x) => x.key).sort()).toEqual([
        "outbound:external.test",
        "start",
      ]);
    });
    it("updates derived data in worker transactions and reports realtime without fabricated people", async () => {
      const site = (await provision.getSite(scope))!;
      const now = new Date().toISOString();
      const e = makeEvent(now, {
        sessionId: randomUUID(),
        visitorId: randomUUID(),
        campaign: { source: "newsletter", medium: "email", name: "winter" },
      });
      await db.query(
        "INSERT INTO analytics.dedupe(workspace_id,project_id,site_id,event_id) VALUES($1,$2,$3,$4)",
        [scope.workspaceId, scope.projectId, scope.siteId, e.id],
      );
      await db.query(
        "INSERT INTO analytics.inbox(workspace_id,project_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)",
        [scope.workspaceId, scope.projectId, scope.siteId, e.id, e],
      );
      expect(await worker.processBatch(scope)).toEqual({
        processed: 1,
        failed: 0,
      });
      const r = await report.readRealtime(scope);
      expect(r.metrics).toMatchObject({
        pageviews: 1,
        sessions: 1,
        visitors: 1,
      });
      expect(+new Date(r.period.end) - +new Date(r.period.start)).toBe(300000);
      expect(
        (
          await worker.scoped(scope, (c) =>
            c.query("SELECT * FROM analytics.campaigns"),
          )
        ).rowCount,
      ).toBe(1);
      expect(site.id).toBe(scope.siteId);
    });
  },
);
