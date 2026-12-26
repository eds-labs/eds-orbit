import { randomBytes, randomUUID } from "node:crypto";
import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { buildServer } from "../../server.ts";
import { closeDatabase, authDb } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import {
  setEntitlementsResolver,
  defaultEntitlements,
} from "../../platform/entitlements/entitlements.ts";
import { setMemberModuleRoles } from "../../platform/tenancy/module-roles.ts";
import { create, entity, data, update, encrypt } from "../../shared.ts";
import { createSite } from "./service.ts";
import { analyticsImportJob } from "./import-jobs.ts";
import {
  executeAnalyticsImport,
  IMPORT_KIND,
  IMPORT_QUEUE,
  authorizedImportBinding,
} from "./imports.ts";
import {
  importMatomoSnapshot,
  normalizeMatomoReport,
  type MatomoImportInput,
  type MatomoSnapshot,
} from "../marketing/analytics/matomo.ts";
const remote = vi.hoisted(() => ({
  specs: new Map<string, any>(),
  batches: new Map<string, any>(),
  rows: new Map<string, any>(),
  calls: [] as any[],
  loseAck: false,
  readHook: null as null | (() => Promise<void>),
}));
vi.mock("./store.ts", () => ({
  analyticsImportStore: () => ({
    createImport: async (_scope: unknown, spec: any) => {
      remote.specs.set(spec.id, spec);
    },
    applyImportBatch: async (scope: any, batch: any) => {
      remote.calls.push(JSON.parse(JSON.stringify(batch)));
      const old = remote.batches.get(batch.batchId);
      if (old) {
        expect(old.batch).toEqual(batch);
        return old.result;
      }
      let applied = 0,
        unchanged = 0,
        stale = 0;
      for (const row of batch.rows) {
        const key = scope.siteId + ":" + row.rowKey,
          prev = remote.rows.get(key);
        if (prev && prev.correctionVersion > row.correctionVersion) {
          stale++;
          continue;
        }
        if (prev && prev.correctionVersion === row.correctionVersion) {
          unchanged++;
          continue;
        }
        remote.rows.set(key, {
          ...row,
          siteId: scope.siteId,
          importId: batch.importId,
        });
        applied++;
      }
      const result = {
        applied,
        unchanged,
        stale,
        checkpoint: batch.expectedCheckpoint + 1,
        status: batch.complete ? "complete" : "running",
      };
      remote.batches.set(batch.batchId, {
        batch: JSON.parse(JSON.stringify(batch)),
        result,
      });
      if (remote.loseAck) {
        remote.loseAck = false;
        throw new Error("synthetic loss after commit");
      }
      return result;
    },
    close: async () => {},
  }),
  analyticsReportStore: () => ({
    readHistory: async (scope: any, input: any) => {
      if (remote.readHook) await remote.readHook();
      const rows = [...remote.rows.values()].filter(
        (r) =>
          r.siteId === scope.siteId &&
          r.date >= input.startDate &&
          r.date <= input.endDate,
      );
      return {
        source: "matomo-import",
        metricDefinition: "matomo-import-history-v1",
        rows: rows.slice(input.offset, input.offset + input.limit),
        totalRows: rows.length,
        dataThrough: null,
        quality: {
          status: "partial",
          reasons: ["SOURCE_LIMITATIONS_PRESENT"],
          missingDays: [],
        },
        period: { startDate: input.startDate, endDate: input.endDate },
      };
    },
    close: async () => {},
  }),
  analyticsProvisionStore: () => {
    throw new Error("unexpected provisioning credential");
  },
}));
describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "authorized historical aggregate transfer",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>,
      p: AdsProject,
      siteId: string,
      otherSiteId: string,
      connectionId: string,
      runId: string,
      changedSourceId: string;
    const base = () => `/analytics/sites/${siteId}`;
    const input = () => ({
      connectionId,
      matomoSiteId: "17",
      timezone: "UTC",
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      goalMappings: [],
    });
    beforeAll(async () => {
      for (const key of [
        "ORBIT_MODULES",
        "ORBIT_MODULE_ROLES",
        "ORBIT_ANALYTICS",
        "ORBIT_MARKETING",
      ])
        vi.stubEnv(key, "true");
      vi.stubEnv("ORBIT_CONNECTIONS_CUTOVER", "");
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["analytics", "marketing", "knowledge"]),
      }));
      app = await buildServer();
      p = await createAdsProject({ app, enabled: false });
      await p.run(async (tx) => {
        const t = { workspaceId: p.workspaceId, projectId: p.projectId };
        await tx.projectModule.createMany({
          data: ["analytics", "marketing"].map((moduleId) => ({
            ...t,
            moduleId,
            enabled: true,
            moduleVersion: "1",
            changedBy: p.owner.userId,
          })),
        });
        siteId = (
          await createSite(tx, p.owner, {
            name: "History target",
            allowedOrigins: ["https://import.invalid"],
          })
        ).id;
        otherSiteId = (
          await createSite(tx, p.owner, {
            name: "Other target",
            allowedOrigins: ["https://other.invalid"],
          })
        ).id;
        connectionId = (
          await create(tx, p.owner, "connectors", {
            provider: "matomo",
            name: "Imported source",
            siteId: 17,
            status: "read_verified",
            encryptedCredential: encrypt(
              "synthetic-history-token",
              process.env.CREDENTIAL_KEY!,
            ),
          })
        ).id;
        const seed = async (
          method: MatomoImportInput["method"],
          date: string,
          payload: unknown,
        ) => {
          const i: MatomoImportInput = {
            connectorId: connectionId,
            siteId: 17,
            date,
            siteTimezone: "UTC",
            currency: "EUR",
            method,
          };
          const s: MatomoSnapshot = {
            source: "matomo",
            siteId: 17,
            method,
            period: "day",
            date,
            siteTimezone: "UTC",
            fetchedAt: new Date().toISOString(),
            data: payload as any,
            complete: false,
            limit: 1000,
            goalsConfigured: null,
          };
          for (const normalized of normalizeMatomoReport(i, s)) {
            const row = await create(tx, p.owner, "metrics", normalized);
            changedSourceId = row.id;
          }
        };
        await seed("VisitsSummary.get", "2026-12-01", {
          nb_visits: 3,
          nb_pageviews: 6,
          nb_uniq_visitors: 2,
        });
        await seed("VisitsSummary.get", "2026-12-02", {
          nb_visits: 4,
          nb_pageviews: 7,
          nb_uniq_visitors: 3,
        });
        await seed(
          "Actions.getPageUrls",
          "2026-12-01",
          Array.from({ length: 201 }, (_, i) => ({
            label: `https://import.invalid/page-${i}?secret=discarded`,
            nb_visits: 1,
            nb_hits: 1,
          })),
        );
      });
    });
    beforeEach(() => {
      remote.readHook = null;
    });
    afterAll(async () => {
      setEntitlementsResolver(undefined);
      await app?.close();
      await p?.cleanup();
      await closeDatabase();
      vi.unstubAllEnvs();
    });
    it("reads captured organic Matomo evidence, including zero and the import receipt", async () => {
      const fixtureInput: MatomoImportInput = {
        connectorId: connectionId,
        siteId: 17,
        date: "2026-12-03",
        siteTimezone: "UTC",
        currency: "EUR",
        method: "VisitsSummary.get",
        segment: "organic_search",
      };
      await p.run((tx) => importMatomoSnapshot(tx, p.owner, fixtureInput, {
        source: "matomo",
        siteId: 17,
        method: fixtureInput.method,
        period: "day",
        date: fixtureInput.date,
        siteTimezone: "UTC",
        segment: "organic_search",
        fetchedAt: "2026-12-04T00:01:00Z",
        data: { nb_visits: 0, nb_pageviews: 0, bounce_count: 0, sum_visit_length: 0 },
        complete: false,
        limit: 1_000,
        goalsConfigured: null,
      }));
      const query = new URLSearchParams({
        datasetKind: "marketing",
        connectionId,
        externalSiteId: "17",
        timezone: "UTC",
        startDate: "2026-12-03",
        endDate: "2026-12-04",
        segment: "organic_search",
        reportMethod: "VisitsSummary.get",
        limit: "1",
      });
      const response = await p.call("owner", "GET", base() + "/matomo-reports?" + query);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        source: "matomo-marketing",
        dataset: { kind: "marketing", connectionId, externalSiteId: "17" },
        segment: "organic_search",
        rows: [{ date: fixtureInput.date, complete: false,
          metrics: { sessions: 0, pageviews: 0, bounceCount: 0, visitDurationSeconds: 0 },
        }],
        totalRows: 1,
        lastCheckedAt: expect.any(String),
        quality: { missingDays: ["2026-12-04"] },
      });
      expect(response.body).not.toContain("synthetic-history-token");
      query.set("segment", "all");
      const total = await p.call("owner", "GET", base() + "/matomo-reports?" + query);
      expect(total.statusCode, total.body).toBe(200);
      expect(total.json()).toMatchObject({ rows: [], totalRows: 0, quality: { status: "empty" } });
      query.set("connectionId", randomUUID());
      expect((await p.call("owner", "GET", base() + "/matomo-reports?" + query)).statusCode).toBe(403);
      expect(remote.calls).toHaveLength(0);
    });
    it("previews verified stored observations without remote writes or external calls, and denies viewer mutation", async () => {
      expect(
        (await p.call("viewer", "POST", base() + "/imports/preview", input()))
          .statusCode,
      ).toBe(403);
      const sources = await p.call("owner", "GET", base() + "/imports/sources");
      expect(sources.statusCode, sources.body).toBe(200);
      expect(sources.json().sources[0]).toMatchObject({
        binding: { connectionId, siteId: "17" },
        timezones: ["UTC"],
      });
      const preview = await p.call(
        "owner",
        "POST",
        base() + "/imports/preview",
        input(),
      );
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json().coverage).toEqual({
        totalRows: 203,
        previewRows: 200,
        missingDays: [],
      });
      expect(remote.calls).toHaveLength(0);
      expect(
        (
          await p.call("owner", "POST", base() + "/imports", {
            ...input(),
            fingerprint: "0".repeat(64),
          })
        ).statusCode,
      ).toBe(409);
      const created = await p.call("owner", "POST", base() + "/imports", {
        ...input(),
        fingerprint: preview.json().fingerprint,
      });
      expect(created.statusCode, created.body).toBe(202);
      runId = created.json().id;
      expect(created.body).not.toContain("synthetic-history-token");
      expect(
        await p.run((tx) =>
          tx.outbox.count({
            where: {
              workspaceId: p.workspaceId,
              projectId: p.projectId,
              topic: IMPORT_QUEUE,
            },
          }),
        ),
      ).toBeGreaterThan(0);
      const privateKind = await p.call("owner", "GET", "/analytics_imports");
      expect(privateKind.statusCode).toBe(400);
      expect(privateKind.body).not.toContain(runId);
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            `/analytics/sites/${otherSiteId}/imports/${runId}`,
          )
        ).statusCode,
      ).toBe(404);
    });
    it("replays the exact staged batch after lost acknowledgement, then resumes and imports source corrections idempotently", async () => {
      remote.loseAck = true;
      await expect(executeAnalyticsImport(p.owner, runId)).rejects.toThrow(
        "synthetic loss",
      );
      const pending = await p.run((tx) =>
        entity(tx, p.owner, IMPORT_KIND, runId),
      );
      expect(data(pending).pending.batch.rows).toHaveLength(200);
      await p.run(async (tx) => {
        const row = await entity(tx, p.owner, "metrics", changedSourceId);
        await update(tx, p.owner, row, { ...data(row), pageviews: 9 });
      });
      await executeAnalyticsImport(p.owner, runId);
      expect(remote.calls[0]).toEqual(remote.calls[1]);
      await executeAnalyticsImport(p.owner, runId);
      const status = await p.call(
        "viewer",
        "GET",
        base() + `/imports/${runId}`,
      );
      expect(status.statusCode, status.body).toBe(200);
      expect(status.json()).toMatchObject({
        status: "partial",
        progress: { checkpoint: 2, processedRows: 203, totalRows: 203 },
      });
      expect(status.body).not.toContain("pending");
      expect(remote.rows.size).toBe(203);
      expect([...remote.rows.values()].some((r) => r.label.includes("?"))).toBe(
        false,
      );
      const preview = await p.call(
        "owner",
        "POST",
        base() + "/imports/preview",
        input(),
      );
      const rerun = await p.call("owner", "POST", base() + "/imports", {
        ...input(),
        fingerprint: preview.json().fingerprint,
      });
      expect(rerun.statusCode, rerun.body).toBe(202);
      const id = rerun.json().id;
      await executeAnalyticsImport(p.owner, id);
      await executeAnalyticsImport(p.owner, id);
      expect(remote.rows.size).toBe(203);
      const changed = await p.run((tx) =>
        entity(tx, p.owner, "metrics", changedSourceId),
      );
      expect(
        remote.rows.get(siteId + ":" + data(changed).externalId),
      ).toMatchObject({ correctionVersion: 2, metrics: { pageviews: 9 } });
    });
    it("reads history with live source rights and withholds it after mid-read source revocation", async () => {
      const query = `?importId=${runId}&startDate=2026-12-01&endDate=2026-12-02&limit=5`;
      const r = await p.call("viewer", "GET", base() + "/history" + query);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toMatchObject({
        source: "matomo-import",
        totalRows: 203,
      });
      expect(r.json().rows).toHaveLength(5);
      remote.readHook = async () => {
        await p.run(async (tx) => {
          const row = await entity(tx, p.owner, "connectors", connectionId);
          await update(tx, p.owner, row, { ...data(row), status: "error" });
        });
      };
      expect(
        (await p.call("viewer", "GET", base() + "/history" + query)).statusCode,
      ).toBe(403);
      await p.run(async (tx) => {
        const row = await entity(tx, p.owner, "connectors", connectionId);
        await update(tx, p.owner, row, {
          ...data(row),
          status: "read_verified",
        });
      });
    });
    it("fences an edited target config and prevents unauthorized source selection", async () => {
      const preview = await p.call(
        "owner",
        "POST",
        base() + "/imports/preview",
        input(),
      );
      await p.run(async (tx) => {
        const row = await entity(tx, p.owner, "analytics_sites", siteId);
        await update(tx, p.owner, row, { ...data(row), configVersion: 2 });
      });
      expect(
        (
          await p.call("owner", "POST", base() + "/imports", {
            ...input(),
            fingerprint: preview.json().fingerprint,
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await p.call("owner", "POST", base() + "/imports/preview", {
            ...input(),
            connectionId: randomUUID(),
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await p.call("owner", "POST", base() + "/imports/preview", {
            ...input(),
            goalMappings: [
              {
                externalGoalId: "99",
                nativeGoalId: randomUUID(),
                nativeGoalRevision: 1,
              },
            ],
          })
        ).statusCode,
      ).toBe(409);
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { marketing: "none" },
      });
      await expect(
        authorizedImportBinding(p.viewer, siteId, runId),
      ).rejects.toMatchObject({ status: 403 });
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { marketing: null },
      });
    });
    it("persists safe worker retry state, enforces edit versions and denies disabled source modules before writes", async () => {
      const preview = await p.call(
        "owner",
        "POST",
        base() + "/imports/preview",
        input(),
      );
      const created = await p.call("owner", "POST", base() + "/imports", {
        ...input(),
        fingerprint: preview.json().fingerprint,
      });
      expect(created.statusCode, created.body).toBe(202);
      const id = created.json().id;
      const context = async () => {
        const row = await p.run((tx) => entity(tx, p.owner, IMPORT_KIND, id));
        return {
          scope: p.owner,
          jobId: data(row).currentJobId,
          job: { resourceId: id, attempts: 1, maxAttempts: 3 },
          executionMode: "test" as const,
        };
      };
      remote.loseAck = true;
      await expect(
        analyticsImportJob.handler(await context()),
      ).rejects.toMatchObject({ code: "ANALYTICS_IMPORT_FAILED", status: 503 });
      let status = await p.call("owner", "GET", base() + `/imports/${id}`);
      expect(status.json().status).toBe("retry_scheduled");
      expect(status.body).not.toContain("synthetic loss");
      await analyticsImportJob.handler(await context());
      const before = remote.calls.length;
      await p.run((tx) =>
        tx.projectModule.updateMany({
          where: {
            workspaceId: p.workspaceId,
            projectId: p.projectId,
            moduleId: "marketing",
          },
          data: { enabled: false },
        }),
      );
      expect(await analyticsImportJob.handler(await context())).toMatchObject({
        status: "failed",
      });
      expect(remote.calls).toHaveLength(before);
      await p.run((tx) =>
        tx.projectModule.updateMany({
          where: {
            workspaceId: p.workspaceId,
            projectId: p.projectId,
            moduleId: "marketing",
          },
          data: { enabled: true },
        }),
      );
      status = await p.call("owner", "GET", base() + `/imports/${id}`);
      expect(status.json().status).toBe("failed");
      expect(
        (
          await p.call("viewer", "POST", base() + `/imports/${id}/retry`, {
            version: status.json().version,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await p.call("owner", "POST", base() + `/imports/${id}/retry`, {
            version: status.json().version + 1,
          })
        ).statusCode,
      ).toBe(409);
      const retry = await p.call(
        "owner",
        "POST",
        base() + `/imports/${id}/retry`,
        { version: status.json().version },
      );
      expect(retry.statusCode, retry.body).toBe(200);
      await analyticsImportJob.handler(await context());
      status = await p.call("owner", "GET", base() + `/imports/${id}`);
      expect(status.json().status).toBe("partial");
    });
    it("rejects target revisions and source revisions before independent writes", async () => {
      const preview = await p.call(
        "owner",
        "POST",
        base() + "/imports/preview",
        input(),
      );
      const created = await p.call("owner", "POST", base() + "/imports", {
        ...input(),
        fingerprint: preview.json().fingerprint,
      });
      expect(created.statusCode, created.body).toBe(202);
      const id = created.json().id;
      const before = remote.calls.length;
      await p.run(async (tx) => {
        const row = await entity(tx, p.owner, "analytics_sites", siteId);
        await update(tx, p.owner, row, { ...data(row), configVersion: 3 });
      });
      await expect(executeAnalyticsImport(p.owner, id)).rejects.toMatchObject({
        code: "ANALYTICS_IMPORT_BINDING_CHANGED",
      });
      expect(remote.calls).toHaveLength(before);
      await p.run(async (tx) => {
        const row = await entity(tx, p.owner, "analytics_sites", siteId);
        await update(tx, p.owner, row, { ...data(row), configVersion: 2 });
        const c = await entity(tx, p.owner, "connectors", connectionId);
        await update(tx, p.owner, c, { ...data(c), name: "Updated source" });
      });
      await expect(executeAnalyticsImport(p.owner, id)).rejects.toMatchObject({
        code: "ANALYTICS_IMPORT_BINDING_CHANGED",
      });
      expect(remote.calls).toHaveLength(before);
    });
    it("uses the initiating user's current membership instead of worker owner authority", async () => {
      const path = `/analytics/sites/${otherSiteId}/imports`;
      const preview = await p.call("owner", "POST", path + "/preview", input());
      const created = await p.call("owner", "POST", path, {
        ...input(),
        fingerprint: preview.json().fingerprint,
      });
      expect(created.statusCode, created.body).toBe(202);
      const id = created.json().id;
      const before = remote.calls.length;
      await authDb.workspaceMember.update({
        where: {
          workspaceId_userId: {
            workspaceId: p.workspaceId,
            userId: p.owner.userId,
          },
        },
        data: { role: "viewer" },
      });
      try {
        await expect(
          executeAnalyticsImport({ ...p.owner, userId: "worker" }, id),
        ).rejects.toMatchObject({
          code: "ANALYTICS_IMPORT_ACTOR_REVOKED",
          status: 403,
        });
        expect(remote.calls).toHaveLength(before);
      } finally {
        await authDb.workspaceMember.update({
          where: {
            workspaceId_userId: {
              workspaceId: p.workspaceId,
              userId: p.owner.userId,
            },
          },
          data: { role: "owner" },
        });
      }
    });
  },
);
