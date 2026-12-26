import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { setMemberModuleRoles } from "../../platform/tenancy/module-roles.ts";
import { buildServer } from "../../server.ts";
import { authDb, closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import {
  setEntitlementsResolver,
  defaultEntitlements,
} from "../../platform/entitlements/entitlements.ts";
import { createSite, SITE_KIND } from "./service.ts";
import { entity, data, update } from "../../shared.ts";
import { sessionQualityFixtureMetrics } from "../../../../../packages/module-contracts/test-fixtures/native-analytics-session-quality.ts";
const fake = vi.hoisted(() => ({
  sites: new Map<string, any>(),
  reportCalls: [] as any[],
  hook: null as null | (() => Promise<void>),
  failure: false,
}));
function result(metricDefinition = "orbit-native-v1") {
  return {
    source: "orbit-native",
    metricDefinition,
    period: {
      start: "2026-12-01T00:00:00Z",
      end: "2026-12-02T00:00:00Z",
      timezone: "UTC",
      startDate: "2026-12-01",
      endDate: "2026-12-01",
    },
    metrics:
      metricDefinition === "orbit-native-v2"
        ? sessionQualityFixtureMetrics
        : {
            pageviews: 3,
            events: 1,
            sessions: null,
            visitors: null,
            identifiedSessions: 0,
            identifiedVisitors: 0,
            averageDurationSeconds: null,
            bounceRate: null,
            conversions: null,
          },
    rows: [],
    totalRows: 0,
    dataThrough: "2026-12-01T12:00:00Z",
    quality: {
      status: "partial",
      reasons: ["SESSION_IDS_MISSING"],
      missingDays: [],
      coverage: {
        sessionIdentifiedEvents: 0,
        visitorIdentifiedEvents: 0,
        totalEvents: 4,
      },
    },
  };
}
vi.mock("./store.ts", () => ({
  analyticsReportStore: () => ({
    getSite: async (scope: { siteId: string }) =>
      fake.sites.get(scope.siteId) ?? null,
    readReport: async (
      scope: unknown,
      input: { metricDefinition?: string },
    ) => {
      fake.reportCalls.push({ scope, input });
      if (fake.hook) await fake.hook();
      if (fake.failure) throw new Error("postgres password=private");
      return result(input.metricDefinition);
    },
    readConversions: async (scope: unknown, input: unknown) => {
      fake.reportCalls.push({ scope, input, kind: "conversions" });
      if (fake.hook) await fake.hook();
      if (fake.failure) throw new Error("postgres password=private");
      return { ...result(), totals: { conversions: null }, goals: [] };
    },
    readFunnels: async (scope: unknown, input: unknown) => {
      fake.reportCalls.push({ scope, input, kind: "funnels" });
      if (fake.hook) await fake.hook();
      if (fake.failure) throw new Error("postgres password=private");
      return { ...result(), funnels: [] };
    },
    readGoals: async (scope: unknown) => {
      fake.reportCalls.push({ scope, kind: "goals" });
      if (fake.hook) await fake.hook();
      if (fake.failure) throw new Error("postgres password=private");
      return {
        source: "orbit-native",
        metricDefinition: "orbit-native-v1",
        goals: [],
        funnels: [],
      };
    },
    readRealtime: async (scope: unknown, metricDefinition?: string) => {
      fake.reportCalls.push({
        scope,
        realtime: true,
        ...(metricDefinition && { metricDefinition }),
      });
      return {
        ...result(metricDefinition),
        period: {
          start: "2026-12-01T12:00:00Z",
          end: "2026-12-01T12:05:00Z",
          timezone: "UTC",
        },
      };
    },
    close: async () => {},
  }),
  analyticsProvisionStore: () => {
    throw new Error("report must not use provisioning credentials");
  },
}));
describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "native report API authority",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>,
      project: AdsProject,
      other: AdsProject;
    let siteId: string;
    let granted = true;
    const query =
      "?startDate=2026-12-01&endDate=2026-12-01&compare=year&dimension=page&filterSource=search&filterCountry=DE&filterRegion=DE-BW&filterSearchEngine=google&filterSocial=unknown";
    beforeAll(async () => {
      vi.stubEnv("ORBIT_ANALYTICS", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      vi.stubEnv("ORBIT_STUDIO_TABLES", "true");
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(granted ? ["analytics"] : []),
      }));
      app = await buildServer();
      project = await createAdsProject({ app, enabled: false });
      other = await createAdsProject({ enabled: false });
      for (const p of [project, other])
        await p.run((tx) =>
          tx.projectModule.create({
            data: {
              workspaceId: p.workspaceId,
              projectId: p.projectId,
              moduleId: "analytics",
              enabled: true,
              moduleVersion: "0.1.0",
              changedBy: p.owner.userId,
            },
          }),
        );
      const site = await project.run((tx) =>
        createSite(tx, project.owner, {
          name: "Read fixture",
          allowedOrigins: ["https://read.invalid"],
          enabled: true,
        }),
      );
      siteId = site.id;
      fake.sites.set(siteId, {
        ...site,
        workspaceId: project.workspaceId,
        projectId: project.projectId,
        configVersion: 1,
        validUntil: new Date(Date.now() + 60_000),
      });
    });
    beforeEach(() => {
      fake.reportCalls = [];
      fake.hook = null;
      fake.failure = false;
    });
    afterAll(async () => {
      await project?.cleanup();
      await other?.cleanup();
      await app?.close();
      setEntitlementsResolver();
      vi.unstubAllEnvs();
      await closeDatabase();
    });
    it("passes current scoped authority and preserves nullable facts for a viewer", async () => {
      const response = await project.call(
        "viewer",
        "GET",
        `/analytics/sites/${siteId}/report${query}`,
      );
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json()).toMatchObject({
        site: { id: siteId, timezone: "UTC" },
        source: "orbit-native",
        metricDefinition: "orbit-native-v1",
        metrics: {
          pageviews: 3,
          sessions: null,
          visitors: null,
          conversions: null,
        },
        quality: { status: "partial" },
      });
      expect(fake.reportCalls[0]).toMatchObject({
        scope: {
          workspaceId: project.workspaceId,
          projectId: project.projectId,
          siteId,
        },
        input: {
          startDate: "2026-12-01",
          endDate: "2026-12-01",
          comparison: "year",
          dimension: "page",
          filters: {
            source: "search",
            country: "DE",
            region: "DE-BW",
            searchEngine: "google",
            social: "unknown",
          },
        },
      });
    });
    it("selects v2 for reports and realtime without loosening query controls", async () => {
      const metricDefinition = "orbit-native-v2";
      for (const path of ["report", "realtime"]) {
        const response = await project.call(
          "viewer",
          "GET",
          `/analytics/sites/${siteId}/${path}?metricDefinition=${metricDefinition}`,
        );
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
          metricDefinition,
          metrics: sessionQualityFixtureMetrics,
        });
      }
      expect(fake.reportCalls[0].input.metricDefinition).toBe(metricDefinition);
      expect(fake.reportCalls[1].metricDefinition).toBe(metricDefinition);
      for (const path of [
        "report?metricDefinition=unknown",
        `realtime?metricDefinition=${metricDefinition}&limit=2`,
        `conversions?metricDefinition=${metricDefinition}`,
      ]) {
        const response = await project.call(
          "viewer",
          "GET",
          `/analytics/sites/${siteId}/${path}`,
        );
        expect(response.statusCode).toBe(400);
      }
      expect(fake.reportCalls).toHaveLength(2);
    });
    it("rejects unknown and cross-project site bindings before analytics access", async () => {
      const foreign = await other.run((tx) =>
        createSite(tx, other.owner, {
          name: "Other",
          allowedOrigins: ["https://other.invalid"],
        }),
      );
      expect(
        (
          await project.call(
            "owner",
            "GET",
            `/analytics/sites/${foreign.id}/report${query}`,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await project.call(
            "owner",
            "GET",
            `/analytics/sites/${randomUUID()}/report${query}`,
          )
        ).statusCode,
      ).toBe(404);
      expect(fake.reportCalls).toHaveLength(0);
    });
    it("rejects malformed or oversized query controls before store read", async () => {
      for (const suffix of [
        "?startDate=2026-01-01",
        "?limit=99999",
        "?workspaceId=spoof",
        "?dimension=sql",
        "?filterPage=https%3A%2F%2Ftest.invalid%2F%3Ftoken%3Dsecret",
      ])
        expect(
          (
            await project.call(
              "owner",
              "GET",
              `/analytics/sites/${siteId}/report${suffix}`,
            )
          ).statusCode,
        ).toBe(400);
      expect(fake.reportCalls).toHaveLength(0);
    });
    it("rechecks entitlement after report execution and withholds facts", async () => {
      fake.hook = async () => {
        granted = false;
      };
      const response = await project.call(
        "owner",
        "GET",
        `/analytics/sites/${siteId}/report${query}`,
      );
      granted = true;
      expect(response.statusCode).toBe(403);
      expect(response.body).not.toContain("pageviews");
    });
    it("rechecks membership after report execution and withholds facts", async () => {
      fake.hook = async () => {
        await authDb.projectMember.deleteMany({
          where: {
            projectId: project.projectId,
            userId: project.viewer.userId,
          },
        });
      };
      const response = await project.call(
        "viewer",
        "GET",
        `/analytics/sites/${siteId}/report${query}`,
      );
      expect(response.statusCode).toBe(403);
      expect(response.body).not.toContain("pageviews");
      await authDb.projectMember.create({
        data: {
          workspaceId: project.workspaceId,
          projectId: project.projectId,
          userId: project.viewer.userId,
          role: "viewer",
        },
      });
    });
    it("requires a current provisioned binding and masks storage failures", async () => {
      const site = fake.sites.get(siteId);
      fake.sites.set(siteId, { ...site, configVersion: 99 });
      expect(
        (
          await project.call(
            "owner",
            "GET",
            `/analytics/sites/${siteId}/report${query}`,
          )
        ).statusCode,
      ).toBe(409);
      fake.sites.set(siteId, site);
      fake.failure = true;
      const response = await project.call(
        "owner",
        "GET",
        `/analytics/sites/${siteId}/report${query}`,
      );
      expect(response.statusCode).toBe(503);
      expect(response.body).not.toContain("private");
    });
    it("retains the actual realtime window and flags stale configuration without denying historical reads", async () => {
      const old = fake.sites.get(siteId);
      fake.sites.set(siteId, { ...old, validUntil: new Date(0) });
      const response = await project.call(
        "viewer",
        "GET",
        `/analytics/sites/${siteId}/realtime`,
      );
      expect(response.statusCode).toBe(200);
      expect(response.json().period).toMatchObject({
        start: "2026-12-01T12:00:00Z",
        end: "2026-12-01T12:05:00Z",
      });
      expect(response.json().quality.reasons).toContain("CONFIGURATION_STALE");
      fake.sites.set(siteId, old);
    });
    it("gates the Studio runtime report table by the same Analytics authority", async () => {
      const path = "/studio/tables/analytics.report/active";
      const read = await project.call("viewer", "GET", path);
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({
        canEdit: false,
        definition: { id: "analytics.report", module: "analytics" },
      });
      granted = false;
      expect((await project.call("viewer", "GET", path)).statusCode).toBe(403);
      granted = true;
      vi.stubEnv("ORBIT_ANALYTICS", "false");
      expect((await project.call("viewer", "GET", path)).statusCode).toBe(404);
      vi.stubEnv("ORBIT_ANALYTICS", "true");
      await setMemberModuleRoles(project.owner, project.viewer.userId, {
        roles: { analytics: "none" },
      });
      expect((await project.call("viewer", "GET", path)).statusCode).toBe(404);
      expect(
        (
          await project.call(
            "viewer",
            "GET",
            `/analytics/sites/${siteId}/report${query}`,
          )
        ).statusCode,
      ).toBe(404);
      await setMemberModuleRoles(project.owner, project.viewer.userId, {
        roles: { analytics: null },
      });
    });
    it.each(["conversions", "funnels", "goals"])(
      "guards %s reads, rejects foreign bindings and withholds revoked results",
      async (path) => {
        const suffix = path === "goals" ? "" : query;
        const url = `/analytics/sites/${siteId}/${path}${suffix}`;
        const read = await project.call("viewer", "GET", url);
        expect(read.statusCode).toBe(200);
        expect(read.json()).toMatchObject({
          source: "orbit-native",
          quality: { status: expect.any(String) },
          site: { id: siteId },
        });
        const old = fake.sites.get(siteId);
        fake.sites.set(siteId, { ...old, projectId: other.projectId });
        expect((await project.call("viewer", "GET", url)).statusCode).toBe(403);
        fake.sites.set(siteId, old);
        fake.failure = true;
        const failed = await project.call("viewer", "GET", url);
        expect(failed.statusCode).toBe(503);
        expect(failed.body).not.toContain("private");
        fake.failure = false;
        fake.hook = async () => {
          granted = false;
        };
        const revoked = await project.call("viewer", "GET", url);
        granted = true;
        expect(revoked.statusCode).toBe(403);
        expect(revoked.body).not.toContain("orbit-native");
      },
    );
    it("does not release facts after a concurrent Core configuration change", async () => {
      fake.hook = async () => {
        await project.run(async (tx) => {
          const row = await entity(tx, project.owner, SITE_KIND, siteId);
          await update(tx, project.owner, row, {
            ...data(row),
            configVersion: 2,
          });
        });
      };
      const response = await project.call(
        "owner",
        "GET",
        `/analytics/sites/${siteId}/report${query}`,
      );
      expect(response.statusCode).toBe(409);
      expect(response.body).not.toContain("pageviews");
    });
  },
);
