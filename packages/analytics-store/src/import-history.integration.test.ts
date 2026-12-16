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
  type ImportSpec,
  type ImportBatchInput,
  type ImportedRow,
} from "./index.ts";
const enabled = process.env.ORBIT_ANALYTICS_DB_TEST === "1";
describe.skipIf(!enabled)("separate historical aggregate imports", () => {
  let admin: Client,
    db: Client,
    report: ReturnType<typeof createAnalyticsStore>,
    worker: ReturnType<typeof createAnalyticsStore>,
    importer: ReturnType<typeof createAnalyticsStore>,
    provision: ReturnType<typeof createAnalyticsStore>;
  let scope: AnalyticsScope;
  let importerUrl: string;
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
      if (kind === "import") importerUrl = url.toString();
      return createAnalyticsStore(url.toString());
    };
    importer = await make("import");
    report = await make("report");
    worker = await make("worker");
    provision = await make("provision");
  });
  afterAll(async () => {
    await Promise.all([
      report?.close(),
      worker?.close(),
      provision?.close(),
      importer?.close(),
    ]);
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

  function spec(extra: Partial<ImportSpec> = {}): ImportSpec {
    return {
      id: randomUUID(),
      connectionId: randomUUID(),
      externalSiteId: "1",
      metricDefinition: "matomo-original-v1",
      timezone: "Europe/Berlin",
      startDate: "2024-03-30",
      endDate: "2024-04-01",
      targetConfigVersion: 1,
      reports: ["daily", "page", "source", "campaign", "conversion"],
      goalMappings: [],
      ...extra,
    };
  }
  function row(extra: Partial<ImportedRow> = {}): ImportedRow {
    return {
      report: "daily",
      reportMethod: "VisitsSummary.get",
      date: "2024-03-31",
      rowKey: "summary",
      label: "All visits",
      segment: "all",
      metrics: { sessions: 10, pageviews: 20, visitors: 8 },
      sourceReceivedAt: "2026-12-16T12:00:00Z",
      complete: true,
      limitations: [],
      deleted: false,
      ...extra,
    };
  }
  function batch(
    s: ImportSpec,
    extra: Partial<ImportBatchInput> = {},
  ): ImportBatchInput {
    return {
      importId: s.id,
      batchId: randomUUID(),
      expectedCheckpoint: 0,
      correctionVersion: 1,
      rows: [row()],
      cursor: { date: "2024-03-31", report: "daily", offset: 1 },
      complete: false,
      ...extra,
    };
  }
  function query(s: ImportSpec) {
    return {
      connectionId: s.connectionId,
      externalSiteId: s.externalSiteId,
      startDate: s.startDate,
      endDate: s.endDate,
    };
  }
  it("dry runs without facts, resumes after reconnect and replays atomic checkpoints without synthesizing events", async () => {
    const s = spec();
    expect(await importer.health()).toBe(true);
    await importer.createImport(scope, s);
    const b = batch(s);
    expect(
      await importer.applyImportBatch(scope, { ...b, dryRun: true }),
    ).toMatchObject({ applied: 1, checkpoint: 0, dryRun: true });
    expect((await report.readHistory(scope, query(s))).totalRows).toBe(0);
    expect((await report.readImportStatus(scope, s.id))?.checkpoint).toBe(0);
    const accepted = await importer.applyImportBatch(scope, b);
    expect(accepted).toMatchObject({ applied: 1, checkpoint: 1 });
    await importer.close();
    importer = createAnalyticsStore(importerUrl);
    expect(await importer.applyImportBatch(scope, b)).toMatchObject({
      applied: 1,
      checkpoint: 1,
      replayed: true,
    });
    expect((await importer.readImportStatus(scope, s.id))?.cursor).toEqual(
      b.cursor,
    );
    const next = batch(s, {
      expectedCheckpoint: 1,
      rows: [
        row({ date: "2024-04-01", metrics: { sessions: 7, visitors: 8 } }),
      ],
      cursor: { date: "2024-04-01", report: "daily", offset: 1 },
      complete: true,
    });
    await importer.applyImportBatch(scope, next);
    const history = await report.readHistory(scope, query(s));
    expect(history).toMatchObject({
      source: "matomo-import",
      totalRows: 2,
      quality: { status: "partial", missingDays: ["2024-03-30"] },
    });
    expect(history.rows.map((r) => r.metrics.visitors)).toEqual([8, 8]);
    expect(history).not.toHaveProperty("totals");
    expect(history.rows[0]).toMatchObject({
      metricDefinition: s.metricDefinition,
      timezone: s.timezone,
      reportMethod: "VisitsSummary.get",
      connectionId: s.connectionId,
      correctionVersion: 1,
    });
    expect((await report.readImportStatus(scope, s.id))?.status).toBe(
      "complete",
    );
    expect(
      (
        await db.query(
          "SELECT count(*)::int n FROM analytics.events WHERE site_id=$1",
          [scope.siteId],
        )
      ).rows[0].n,
    ).toBe(0);
    expect(
      (
        await report.readReport(scope, {
          startDate: "2024-03-31",
          endDate: "2024-03-31",
        })
      ).metrics.pageviews,
    ).toBe(0);
  });
  it("preserves immutable source identities and audit revisions with monotonic corrections and tombstones", async () => {
    const s = spec();
    await importer.createImport(scope, s);
    await importer.applyImportBatch(scope, batch(s));
    const correction = spec({ ...s, id: randomUUID() });
    await importer.createImport(scope, correction);
    await importer.applyImportBatch(
      scope,
      batch(correction, {
        rows: [row({ correctionVersion: 3, metrics: { sessions: 12 } })],
        complete: true,
      }),
    );
    const stale = spec({ ...s, id: randomUUID() });
    await importer.createImport(scope, stale);
    expect(
      await importer.applyImportBatch(
        scope,
        batch(stale, {
          rows: [row({ correctionVersion: 2, metrics: { sessions: 99 } })],
        }),
      ),
    ).toMatchObject({ stale: 1, applied: 0 });
    expect(
      (await report.readHistory(scope, query(s))).rows[0].metrics.sessions,
    ).toBe(12);
    await expect(
      importer.scoped(scope, (c) =>
        c.query(
          "UPDATE analytics.historical_rows SET source_date='2024-03-30'",
        ),
      ),
    ).rejects.toThrow("ANALYTICS_IMPORT_IDENTITY_IMMUTABLE");
    await expect(
      importer.scoped(scope, (c) =>
        c.query("UPDATE analytics.historical_rows SET correction_version=1"),
      ),
    ).rejects.toThrow("ANALYTICS_IMPORT_REVISION_CONFLICT");
    await expect(
      importer.applyImportBatch(
        scope,
        batch(stale, {
          expectedCheckpoint: 1,
          rows: [row({ correctionVersion: 3, metrics: { sessions: 99 } })],
        }),
      ),
    ).rejects.toThrow("ANALYTICS_IMPORT_REVISION_CONFLICT");
    expect((await report.readImportStatus(scope, stale.id))?.checkpoint).toBe(
      1,
    );
    expect(
      (
        await db.query(
          "SELECT correction_version FROM analytics.historical_row_versions WHERE site_id=$1 ORDER BY correction_version",
          [scope.siteId],
        )
      ).rows.map((r) => r.correction_version),
    ).toEqual([1, 3]);
    await importer.applyImportBatch(
      scope,
      batch(stale, {
        expectedCheckpoint: 1,
        rows: [
          row({
            correctionVersion: 4,
            metrics: { sessions: 12 },
            deleted: true,
          }),
        ],
      }),
    );
    expect((await report.readHistory(scope, query(s))).totalRows).toBe(0);
  });
  it("rolls back partial batches, rejects changed replay and fences suspended or changed targets", async () => {
    const s = spec();
    await importer.createImport(scope, s);
    const b = batch(s);
    await importer.applyImportBatch(scope, b);
    await expect(
      importer.applyImportBatch(scope, {
        ...b,
        rows: [row({ metrics: { sessions: 9 } })],
      }),
    ).rejects.toThrow("ANALYTICS_IMPORT_BATCH_CONFLICT");
    await expect(
      importer.applyImportBatch(
        scope,
        batch(s, {
          expectedCheckpoint: 1,
          rows: [row({ rowKey: "new" }), row({ metrics: { sessions: 50 } })],
        }),
      ),
    ).rejects.toThrow("ANALYTICS_IMPORT_REVISION_CONFLICT");
    expect((await report.readHistory(scope, query(s))).totalRows).toBe(1);
    expect((await report.readImportStatus(scope, s.id))?.checkpoint).toBe(1);
    await provision.suspendProject(scope);
    await expect(importer.applyImportBatch(scope, b)).rejects.toThrow(
      "ANALYTICS_IMPORT_TARGET_CHANGED",
    );
    const current = (await provision.getSite(scope))!;
    await provision.provisionSite(
      { ...current, enabled: false, configVersion: 2 },
      1,
    );
    await expect(importer.createImport(scope, spec())).rejects.toThrow(
      "ANALYTICS_IMPORT_TARGET_CHANGED",
    );
    const disabled = spec({ targetConfigVersion: 2 });
    await importer.createImport(scope, disabled);
    await importer.applyImportBatch(scope, batch(disabled));
    expect((await report.readHistory(scope, query(disabled))).totalRows).toBe(
      1,
    );
  });
  it("enforces scoped mapping and independent import/report role privileges, with bounded retention", async () => {
    const gid = randomUUID(),
      current = (await provision.getSite(scope))!;
    await provision.provisionSite(
      {
        ...current,
        configVersion: 2,
        goals: [
          {
            id: gid,
            revision: 1,
            name: "Registration",
            kind: "event",
            match: "registration",
            category: "registration",
            requireServer: false,
            enabled: true,
          },
        ],
      },
      1,
    );
    const s = spec({
      targetConfigVersion: 2,
      goalMappings: [
        { externalGoalId: "3", nativeGoalId: gid, nativeGoalRevision: 1 },
      ],
    });
    await importer.createImport(scope, s);
    await importer.applyImportBatch(
      scope,
      batch(s, {
        rows: [
          row({
            report: "conversion",
            reportMethod: "Goals.get",
            rowKey: "goal_3",
            externalGoalId: "3",
            currency: "EUR",
            metrics: { conversions: 4, revenueMicros: 12340000 },
          }),
        ],
      }),
    );
    const r = (await report.readHistory(scope, query(s))).rows[0];
    expect(r.goalMapping).toEqual(s.goalMappings[0]);
    expect(r.metrics.revenueMicros).toBe(12340000);
    expect(
      (
        await report.readHistory(
          { ...scope, workspaceId: randomUUID() },
          query(s),
        )
      ).totalRows,
    ).toBe(0);
    expect(
      await report.readImportStatus(
        { ...scope, projectId: randomUUID() },
        s.id,
      ),
    ).toBeNull();
    await expect(
      report.createImport(scope, spec({ targetConfigVersion: 2 })),
    ).rejects.toThrow("permission denied");
    await expect(
      importer.scoped(scope, (c) => c.query("SELECT * FROM analytics.events")),
    ).rejects.toThrow("permission denied");
    await expect(
      importer.scoped(scope, (c) =>
        c.query("UPDATE analytics.sites SET enabled=false"),
      ),
    ).rejects.toThrow("permission denied");
    await expect(
      importer.createImport(
        scope,
        spec({
          targetConfigVersion: 2,
          goalMappings: [
            {
              externalGoalId: "5",
              nativeGoalId: randomUUID(),
              nativeGoalRevision: 1,
            },
          ],
        }),
      ),
    ).rejects.toThrow("ANALYTICS_IMPORT_GOAL_UNMAPPED");
    for (const [table, column] of [
      ["historical_rows", "imported_at"],
      ["historical_row_versions", "created_at"],
      ["historical_batches", "created_at"],
      ["historical_imports", "updated_at"],
    ])
      await db.query(
        `UPDATE analytics.${table} SET ${column}=now()-interval '731 days' WHERE site_id=$1`,
        [scope.siteId],
      );
    await worker.retain(scope, 1);
    expect((await report.readHistory(scope, query(s))).totalRows).toBe(0);
  });
  it("serializes concurrent corrections in a consistent lock order and paginates distinct report families", async () => {
    const first = spec(),
      second = { ...first, id: randomUUID() };
    await importer.createImport(scope, first);
    await importer.createImport(scope, second);
    const a = row({ rowKey: "summary_a" }),
      b = row({ rowKey: "summary_b" });
    await Promise.all([
      importer.applyImportBatch(
        scope,
        batch(first, { rows: [a, b], complete: true }),
      ),
      importer.applyImportBatch(
        scope,
        batch(second, {
          rows: [
            { ...b, metrics: { sessions: 22 } },
            { ...a, metrics: { sessions: 22 } },
          ],
          correctionVersion: 2,
          complete: true,
        }),
      ),
    ]);
    expect(
      (await report.readHistory(scope, query(first))).rows.map(
        (r) => r.metrics.sessions,
      ),
    ).toEqual([22, 22]);
    const details = spec({ ...first, id: randomUUID() });
    await importer.createImport(scope, details);
    await importer.applyImportBatch(
      scope,
      batch(details, {
        rows: [
          row({
            report: "page",
            reportMethod: "Actions.getPageUrls",
            rowKey: "page_home",
            label: "https://example.test/",
            metrics: { pageviews: 5, visitors: 3 },
          }),
          row({
            report: "source",
            reportMethod: "Referrers.getReferrerType",
            rowKey: "source_search",
            label: "Search",
            metrics: { sessions: 3 },
          }),
          row({
            report: "campaign",
            reportMethod: "Referrers.getCampaigns",
            rowKey: "campaign_spring",
            label: "spring",
            metrics: { sessions: 2 },
            complete: false,
            limitations: ["SOURCE_REPORT_TRUNCATED"],
          }),
        ],
        complete: true,
      }),
    );
    const all = await report.readHistory(scope, { ...query(first), limit: 2 });
    expect(all.totalRows).toBe(5);
    expect(all.rows).toHaveLength(2);
    expect(all.quality.reasons).toContain("SOURCE_LIMITATIONS_PRESENT");
    expect(all.quality.status).toBe("partial");
    const page = await report.readHistory(scope, {
      ...query(first),
      report: "page",
    });
    expect(page.totalRows).toBe(1);
    expect(page.rows[0].metrics.pageviews).toBe(5);
    const tail = await report.readHistory(scope, {
      ...query(first),
      offset: 4,
    });
    expect(tail.rows).toHaveLength(1);
  });
});
