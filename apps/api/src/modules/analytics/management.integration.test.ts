import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
import { data, entity } from "../../shared.ts";
import {
  createSite,
  changeSite,
  syncSite,
  readSites,
  recordSyncFailure,
  SITE_KIND,
} from "./service.ts";
import { analyticsRevocationTask } from "./revocation.ts";
import { analyticsScheduler } from "./jobs.ts";
import { siteInput, sitePatch } from "./contract.ts";

const remote = vi.hoisted(() => ({
  sites: new Map<string, any>(),
  credential: null as string | null,
  failAfterWrite: false,
  suspended: 0,
}));
vi.mock("./store.ts", () => ({
  analyticsProvisionStore: () => ({
    getSite: async (scope: { siteId: string }) =>
      remote.sites.get(scope.siteId) ?? null,
    provisionSite: async (
      site: any,
      _version: number | undefined,
      hash: string | null,
    ) => {
      remote.sites.set(site.id, site);
      remote.credential = hash;
      if (remote.failAfterWrite) {
        remote.failAfterWrite = false;
        throw new Error("simulated lost acknowledgement");
      }
      return site;
    },
    rotateServerCredential: async (_scope: unknown, hash: string | null) => {
      remote.credential = hash;
    },
    suspendProject: async () => {
      remote.suspended++;
    },
    close: async () => {},
  }),
}));
describe("analytics config schema", () => {
  it("does not default absent fields in a partial update", () => {
    expect(sitePatch.parse({ version: 1, name: "Renamed" })).toEqual({
      version: 1,
      name: "Renamed",
    });
  });
  it("requires exact origins and rejects unknown tenant input", () => {
    expect(
      siteInput.safeParse({
        name: "Test",
        allowedOrigins: ["https://example.test/"],
      }).success,
    ).toBe(false);
    expect(
      siteInput.safeParse({
        name: "Test",
        allowedOrigins: ["https://example.test"],
        workspaceId: "spoof",
      }).success,
    ).toBe(false);
    expect(
      siteInput.parse({
        name: "Test",
        allowedOrigins: ["https://example.test"],
      }),
    ).toMatchObject({ consentRequired: true, enabled: false, timezone: "UTC" });
  });
});
describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "analytics administration authority and durable intents",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>,
      project: AdsProject,
      other: AdsProject;
    let granted = true;
    let siteId: string;
    let version: number;
    beforeAll(async () => {
      vi.stubEnv("ORBIT_ANALYTICS", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(granted ? ["analytics"] : []),
      }));
      app = await buildServer();
      project = await createAdsProject({ app, enabled: false });
      other = await createAdsProject({ app, enabled: false });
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
    });
    afterAll(async () => {
      await project?.cleanup();
      await other?.cleanup();
      await app?.close();
      setEntitlementsResolver();
      vi.unstubAllEnvs();
      await closeDatabase();
    });
    it("owners durably create pending configuration and readers cannot create", async () => {
      const body = {
        name: "Synthetic Analytics",
        allowedOrigins: ["https://example.test"],
        enabled: true,
      };
      expect(
        (await project.call("viewer", "POST", "/analytics/sites", body))
          .statusCode,
      ).toBe(403);
      expect(
        (await project.call("editor", "POST", "/analytics/sites", body))
          .statusCode,
      ).toBe(403);
      const created = await project.call(
        "owner",
        "POST",
        "/analytics/sites",
        body,
      );
      expect(created.statusCode).toBe(201);
      const site = created.json();
      siteId = site.id;
      version = site.version;
      expect(site.sync.state).toBe("pending");
      expect(site.trackingId.length).toBeGreaterThan(16);
      await project.run(async (tx) => {
        expect(
          await tx.outbox.count({
            where: {
              projectId: project.projectId,
              topic: "analytics_config_sync",
            },
          }),
        ).toBe(1);
      });
      const read = await project.call("viewer", "GET", "/analytics/sites");
      expect(read.statusCode).toBe(200);
      expect(read.json().canManage).toBe(false);
    });
    it("rejects generic entity reads and writes for the private configuration kind", async () => {
      const read = await project.call("owner", "GET", "/analytics_sites");
      expect(read.statusCode).not.toBe(200);
      const write = await project.call("owner", "POST", "/analytics_sites", {
        config: { enabled: true },
        serverSecretHash: "injected",
      });
      expect(write.statusCode).not.toBe(201);
    });
    it("enforces tenant boundaries, optimistic versions, disabled flag and licensing", async () => {
      await expect(
        other.run((tx) =>
          changeSite(tx, other.owner, siteId, { version, name: "Other" }),
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(
        (
          await project.call("owner", "PATCH", `/analytics/sites/${siteId}`, {
            version: version + 10,
            name: "Wrong",
          })
        ).statusCode,
      ).toBe(409);
      granted = false;
      expect(
        (await project.call("owner", "GET", "/analytics/sites")).statusCode,
      ).toBe(403);
      granted = true;
      vi.stubEnv("ORBIT_ANALYTICS", "false");
      expect(
        (await project.call("owner", "GET", "/analytics/sites")).statusCode,
      ).toBe(404);
      vi.stubEnv("ORBIT_ANALYTICS", "true");
    });
    it("checks organization, project and module-member activation independently", async () => {
      await expect(
        project.run((tx) =>
          readSites(tx, {
            ...project.viewer,
            moduleRoles: { analytics: "none" },
          }),
        ),
      ).rejects.toMatchObject({ code: "MODULE_NOT_AVAILABLE" });
      await project.run((tx) =>
        tx.projectModule.updateMany({
          where: { projectId: project.projectId, moduleId: "analytics" },
          data: { enabled: false },
        }),
      );
      expect(
        (await project.call("owner", "GET", "/analytics/sites")).statusCode,
      ).toBe(404);
      await project.run((tx) =>
        tx.projectModule.updateMany({
          where: { projectId: project.projectId, moduleId: "analytics" },
          data: { enabled: true },
        }),
      );
      await authDb.organizationModule.create({
        data: {
          workspaceId: project.workspaceId,
          moduleId: "analytics",
          enabled: false,
          changedBy: project.owner.userId,
        },
      });
      expect(
        (await project.call("owner", "GET", "/analytics/sites")).statusCode,
      ).toBe(404);
      await authDb.organizationModule.updateMany({
        where: { workspaceId: project.workspaceId, moduleId: "analytics" },
        data: { enabled: true },
      });
    });
    it("exposes newly generated secret once; durable state and public reads contain only hash/presence", async () => {
      const issued = await project.call(
        "owner",
        "POST",
        `/analytics/sites/${siteId}/server-credential`,
        { version },
      );
      expect(issued.statusCode).toBe(200);
      const result = issued.json();
      expect(result.secret.length).toBeGreaterThan(40);
      version = result.site.version;
      expect(issued.headers["cache-control"]).toBe("no-store");
      await project.run(async (tx) => {
        const row = await entity(tx, project.owner, SITE_KIND, siteId);
        expect(data(row).serverSecretHash).toMatch(/^[a-f0-9]{64}$/);
        expect(JSON.stringify(row)).not.toContain(result.secret);
      });
      const read = await project.call("owner", "GET", "/analytics/sites");
      expect(read.body).not.toContain(result.secret);
      expect(read.body).not.toContain("serverSecretHash");
    });
    it("reconciles an independently committed config after a lost acknowledgement and bounds renewal", async () => {
      const historyBefore = await project.run((tx) =>
        tx.entityVersion.count({ where: { entityId: siteId } }),
      );
      const versionBefore = (
        await project.run((tx) => entity(tx, project.owner, SITE_KIND, siteId))
      ).version;
      remote.failAfterWrite = true;
      await expect(syncSite(project.owner, siteId)).rejects.toMatchObject({
        code: "ANALYTICS_CONFIG_SYNC_FAILED",
      });
      expect(remote.sites.has(siteId)).toBe(true);
      await syncSite(project.owner, siteId);
      const row = await project.run((tx) =>
        entity(tx, project.owner, SITE_KIND, siteId),
      );
      expect(data(row).syncState).toBe("synced");
      expect(row.version).toBe(versionBefore);
      expect(
        await project.run((tx) =>
          tx.entityVersion.count({ where: { entityId: siteId } }),
        ),
      ).toBe(historyBefore);
      expect(
        Date.parse(data(row).validUntil) - Date.parse(data(row).lastSyncedAt),
      ).toBe(15 * 60_000);
      expect(remote.credential).toMatch(/^[a-f0-9]{64}$/);
      const old = remote.sites.get(siteId).validUntil;
      granted = false;
      await expect(
        syncSite(project.owner, siteId, new Date(Date.now() + 60_000)),
      ).rejects.toThrow();
      granted = true;
      expect(remote.sites.get(siteId).validUntil).toEqual(old);
    });
    it("does not overwrite a newer intent with a delayed old failure; renewals batch per project", async () => {
      const before = await project.run((tx) =>
        entity(tx, project.owner, SITE_KIND, siteId),
      );
      await project.run((tx) =>
        changeSite(tx, project.owner, siteId, {
          version: before.version,
          name: "Newer intent",
        }),
      );
      await recordSyncFailure(
        project.owner,
        siteId,
        data(before).configVersion,
        new Date(),
        "OLD_FAILURE",
      );
      expect(
        data(
          await project.run((tx) =>
            entity(tx, project.owner, SITE_KIND, siteId),
          ),
        ).syncState,
      ).toBe("pending");
      const at = new Date();
      await project.run((tx) =>
        analyticsScheduler.sweep(tx, project.owner, at),
      );
      await project.run((tx) =>
        analyticsScheduler.sweep(tx, project.owner, at),
      );
      const jobs = await project.run((tx) =>
        tx.entity.findMany({
          where: { kind: "jobs", data: { path: ["renewal"], equals: "true" } },
        }),
      );
      expect(jobs).toHaveLength(1);
      expect(data(jobs[0]!).resourceId).toBe(project.projectId);
    });
    it("revokes only confirmed disabled projects and leaves capture untouched on Core uncertainty", async () => {
      vi.stubEnv(
        "ANALYTICS_PROVISION_DATABASE_URL",
        "postgres://synthetic:synthetic@127.0.0.1:55432/synthetic",
      );
      const before = remote.suspended;
      await analyticsRevocationTask.run(project.owner);
      expect(remote.suspended).toBe(before);
      granted = false;
      await analyticsRevocationTask.run(project.owner);
      granted = true;
      expect(remote.suspended).toBe(before + 1);
      setEntitlementsResolver(() => {
        throw new Error("Synthetic Core authority unavailable");
      });
      await expect(analyticsRevocationTask.run(project.owner)).rejects.toThrow(
        "Synthetic Core authority unavailable",
      );
      expect(remote.suspended).toBe(before + 1);
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(granted ? ["analytics"] : []),
      }));
      vi.stubEnv("ORBIT_ANALYTICS", "false");
      await analyticsRevocationTask.run(project.owner);
      vi.stubEnv("ORBIT_ANALYTICS", "true");
      expect(remote.suspended).toBe(before + 2);
      await analyticsRevocationTask.run(other.owner);
      expect(remote.suspended).toBe(before + 2);
      vi.stubEnv("ANALYTICS_PROVISION_DATABASE_URL", "");
      await analyticsRevocationTask.run(project.owner);
      expect(remote.suspended).toBe(before + 2);
    });
    it("versions goal/funnel intent, preserves historical semantics and synchronizes atomically", async () => {
      const created = await project.run((tx) =>
        createSite(tx, project.owner, {
          name: "Conversions",
          allowedOrigins: ["https://convert.test"],
          enabled: true,
        }),
      );
      const path = `/analytics/sites/${created.id}/conversion-config`;
      expect((await project.call("viewer", "GET", path)).json()).toMatchObject({
        site: { id: created.id, version: 1 },
        goals: [],
        funnels: [],
        canManage: false,
      });
      const goal = {
        id: randomUUID(),
        revision: 1,
        name: "Registration",
        kind: "event",
        match: "registration",
        category: "registration",
        enabled: true,
        requireServer: false,
      };
      expect(
        (
          await project.call("viewer", "PUT", path, {
            version: 1,
            goals: [goal],
            funnels: [],
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 1,
            goals: [{ ...goal, kind: "url", match: "https://foreign.test/" }],
            funnels: [],
          })
        ).statusCode,
      ).toBe(400);
      const saved = await project.call("owner", "PUT", path, {
        version: 1,
        goals: [goal],
        funnels: [],
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({
        site: { version: 2, sync: { state: "pending" } },
        goals: [goal],
        canManage: true,
      });
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 1,
            goals: [goal],
            funnels: [],
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 2,
            goals: [{ ...goal, match: "changed" }],
            funnels: [],
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 2,
            goals: [{ ...goal, name: "Renamed", enabled: false }],
            funnels: [],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 3,
            goals: [],
            funnels: [],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 4,
            goals: [{ ...goal, match: "changed" }],
            funnels: [],
          })
        ).statusCode,
      ).toBe(409);
      const next = { ...goal, revision: 2, match: "confirmed_registration" };
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 4,
            goals: [next],
            funnels: [],
          })
        ).statusCode,
      ).toBe(200);
      const second = {
        ...goal,
        id: randomUUID(),
        match: "download",
        category: "download",
      };
      const funnel = {
        id: randomUUID(),
        revision: 1,
        name: "Activation",
        enabled: true,
        steps: [
          { goalId: goal.id, goalRevision: 2 },
          { goalId: second.id, goalRevision: 1 },
        ],
        windowSeconds: 3600,
      };
      expect(
        (
          await project.call("owner", "PUT", path, {
            version: 5,
            goals: [next, second],
            funnels: [funnel],
          })
        ).statusCode,
      ).toBe(200);
      await syncSite(project.owner, created.id);
      expect(remote.sites.get(created.id)).toMatchObject({
        goals: [next, second],
        funnels: [funnel],
      });
      const own = await project.call("viewer", "GET", path);
      expect(own.json().site.sync.state).toBe("synced");
      expect(JSON.stringify(own.json())).not.toContain(
        "conversionRevisionHistory",
      );
      const cross = await app.inject({
        method: "GET",
        url: `/api/projects/${other.projectId}/analytics/sites/${created.id}/conversion-config`,
        headers: { cookie: project.cookies.owner },
      });
      expect(cross.statusCode).toBe(404);
    });
    it("rolls back configuration and outbox together on transaction failure", async () => {
      const before = await project.run((tx) =>
        tx.entity.count({ where: { kind: SITE_KIND } }),
      );
      await expect(
        project.run(async (tx) => {
          await createSite(tx, project.owner, {
            name: "Rollback",
            allowedOrigins: ["https://rollback.test"],
          });
          throw new Error("test rollback");
        }),
      ).rejects.toThrow("test rollback");
      expect(
        await project.run((tx) =>
          tx.entity.count({ where: { kind: SITE_KIND } }),
        ),
      ).toBe(before);
    });
    it("isolates immutable test sites from measurement defaults and foreign projects", async () => {
      const measurementOrigin = "https://measurement.example.test";
      const measurement = await project.call(
        "owner",
        "POST",
        "/analytics/sites",
        {
          name: "Measurement site",
          allowedOrigins: [measurementOrigin],
        },
      );
      expect(measurement.statusCode).toBe(201);
      const measurementSiteId = measurement.json().id;
      const body = {
        name: "Internal QA",
        allowedOrigins: ["https://internal.example.test"],
        trafficClass: "test",
        testKind: "internal",
        measurementSiteId,
      };
      expect(
        (await other.call("owner", "POST", "/analytics/sites", body))
          .statusCode,
      ).toBe(404);
      expect(
        (await project.call("viewer", "POST", "/analytics/sites", body))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await project.call("owner", "POST", "/analytics/sites", {
            ...body,
            allowedOrigins: [measurementOrigin],
          })
        ).statusCode,
      ).toBe(409);
      const response = await project.call(
        "owner",
        "POST",
        "/analytics/sites",
        body,
      );
      expect(response.statusCode).toBe(201);
      const qa = response.json();
      expect(qa).toMatchObject({
        trafficClass: "test",
        testKind: "internal",
        measurementSiteId,
      });
      expect(qa.trackingId).not.toBe(measurement.json().trackingId);
      const defaultSites = await project.call(
        "viewer",
        "GET",
        "/analytics/sites",
      );
      expect(
        defaultSites
          .json()
          .sites.some((site: { id: string }) => site.id === qa.id),
      ).toBe(false);
      const testSites = await project.call(
        "viewer",
        "GET",
        "/analytics/sites?trafficClass=test",
      );
      expect(
        testSites.json().sites.map((site: { id: string }) => site.id),
      ).toEqual([qa.id]);

      expect(
        (
          await project.call("owner", "PATCH", `/analytics/sites/${qa.id}`, {
            version: qa.version,
            trafficClass: "measurement",
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await project.call(
            "owner",
            "PATCH",
            `/analytics/sites/${measurementSiteId}`,
            {
              version: measurement.json().version,
              allowedOrigins: body.allowedOrigins,
            },
          )
        ).statusCode,
      ).toBe(409);
    });
  },
);
