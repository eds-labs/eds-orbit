import { readWebsiteAnalytics } from "./providers.ts";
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
import { buildServer } from "../../server.ts";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import {
  setEntitlementsResolver,
  defaultEntitlements,
} from "../entitlements/entitlements.ts";
import { setMemberModuleRoles } from "../tenancy/module-roles.ts";
import { createSite } from "../../modules/analytics/service.ts";
import { create, entity, update, encrypt } from "../../shared.ts";
import { saveSeoOutcomeGoal } from "../../modules/seo/strategy-analytics.ts";
const fake = vi.hoisted(() => ({
  sites: new Map<string, any>(),
  calls: [] as any[],
  hook: null as null | (() => Promise<void>),
  goalId: "",
  noGoals: false,
}));
function observed() {
  return {
    source: "orbit-native",
    metricDefinition: "orbit-native-v1",
    period: {
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      start: "2026-12-01T00:00:00Z",
      end: "2026-12-03T00:00:00Z",
      timezone: "UTC",
    },
    metrics: {
      pageviews: 10,
      events: 2,
      sessions: 4,
      visitors: null,
      identifiedSessions: 4,
      identifiedVisitors: 0,
      averageDurationSeconds: 20,
      bounceRate: 0.25,
      conversions: fake.noGoals ? null : 2,
    },
    rows: [
      {
        key: "https://native.invalid/blog/post/",
        label: "Page",
        pageviews: 10,
        events: 2,
        sessions: 4,
        visitors: null,
      },
    ],
    totalRows: 1,
    dataThrough: "2026-12-03T00:00:00Z",
    quality: {
      status: "partial",
      reasons: ["OBSERVATION_COVERAGE_UNKNOWN"],
      missingDays: [],
      coverage: {
        totalEvents: 12,
        sessionIdentifiedEvents: 12,
        visitorIdentifiedEvents: 0,
      },
    },
    totals: {
      conversions: fake.noGoals ? null : 2,
      convertedSessions: fake.noGoals ? 0 : 1,
      conversionRate: 0.25,
      revenueByCurrency: [
        { currency: "EUR", amountMinor: 2500, minorUnitExponent: 2 },
      ],
      unvaluedConversions: 0,
      currencyMismatchConversions: 0,
    },
    goals: [
      {
        goalId: fake.goalId,
        goalRevision: 1,
        name: "Registration",
        category: "registration",
        conversions: fake.noGoals ? null : 2,
        convertedSessions: fake.noGoals ? 0 : 1,
        conversionRate: 0.25,
        revenueByCurrency: [],
        unvaluedConversions: 2,
        currencyMismatchConversions: 0,
      },
    ],
  };
}
vi.mock("../../modules/analytics/store.ts", () => ({
  analyticsReportStore: () => ({
    getSite: async (s: { siteId: string }) => fake.sites.get(s.siteId) ?? null,
    readConversions: async (scope: unknown, input: unknown) => {
      fake.calls.push({ scope, input });
      if (fake.hook) await fake.hook();
      return observed();
    },
    readGoals: async () => ({
      source: "orbit-native",
      metricDefinition: "orbit-native-v1",
      goals: [
        {
          id: fake.goalId,
          revision: 1,
          name: "Registration",
          category: "registration",
          kind: "event",
          match: "registered",
          enabled: true,
          requireServer: false,
        },
      ],
      funnels: [],
    }),
    close: async () => {},
  }),
  analyticsProvisionStore: () => {
    throw new Error("unexpected provisioning");
  },
}));
describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "native providers and consumer authorization",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>,
      p: AdsProject,
      other: AdsProject,
      siteId: string,
      websiteId: string,
      connectionId: string,
      entryId: string,
      cmsSiteId: string,
      foreignSiteId: string;
    let granted = true;
    const query = () =>
      `?provider=native&siteId=${siteId}&startDate=2026-12-01&endDate=2026-12-02&campaign=spring`;
    beforeAll(async () => {
      for (const key of [
        "ORBIT_MODULES",
        "ORBIT_MODULE_ROLES",
        "ORBIT_ANALYTICS",
        "ORBIT_MARKETING",
        "ORBIT_SOCIAL",
        "ORBIT_ADS",
        "ORBIT_CMS",
        "ORBIT_SEO",
      ])
        vi.stubEnv(key, "true");
      vi.stubEnv("ORBIT_CONNECTIONS_CUTOVER", "");
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(
          granted
            ? [
                "analytics",
                "seo",
                "marketing",
                "social",
                "ads",
                "cms",
                "knowledge",
              ]
            : ["seo", "marketing", "social", "ads", "cms", "knowledge"],
        ),
      }));
      app = await buildServer();
      p = await createAdsProject({ app });
      other = await createAdsProject();
      fake.goalId = randomUUID();
      await p.run(async (tx) => {
        const t = { workspaceId: p.workspaceId, projectId: p.projectId };
        await tx.projectModule.createMany({
          data: ["analytics", "seo", "marketing", "social", "cms"].map(
            (moduleId) => ({
              ...t,
              moduleId,
              enabled: true,
              moduleVersion: "1",
              changedBy: p.owner.userId,
            }),
          ),
        });
        const site = await createSite(tx, p.owner, {
          name: "Synthetic native",
          allowedOrigins: ["https://native.invalid"],
          enabled: true,
        });
        siteId = site.id;
        const core = await entity(tx, p.owner, "analytics_sites", siteId);
        await tx.entity.update({
          where: { id: siteId },
          data: {
            data: {
              ...(core.data as object),
              conversionConfig: {
                goals: [
                  {
                    id: fake.goalId,
                    revision: 1,
                    name: "Registration",
                    category: "registration",
                    kind: "event",
                    match: "registered",
                    enabled: true,
                    requireServer: false,
                  },
                ],
                funnels: [],
              },
            },
          },
        });
        fake.sites.set(siteId, {
          ...site,
          ...t,
          configVersion: 1,
          validUntil: new Date(Date.now() + 60000),
        });
        websiteId = randomUUID();
        await tx.seoWebsite.create({
          data: {
            ...t,
            id: websiteId,
            name: "Native",
            url: "https://native.invalid/",
          },
        });
        connectionId = (
          await create(tx, p.owner, "connectors", {
            name: "Synthetic Matomo",
            provider: "matomo",
            siteId: 17,
            status: "read_verified",
            encryptedCredential: encrypt(
              "synthetic-only",
              process.env.CREDENTIAL_KEY!,
            ),
          })
        ).id;
        await create(tx, p.owner, "metrics", {
          source: "matomo",
          synthetic: false,
          connectorId: connectionId,
          siteId: 17,
          date: "2026-12-01",
          reportMethod: "Referrers.getCampaigns",
          campaign: "spring",
          timezone: "UTC",
          sessions: 3,
          pageviews: 6,
          uniqueVisitors: 2,
          conversions: null,
          complete: true,
        });
        cmsSiteId = randomUUID();
        entryId = randomUUID();
        const revisionId = randomUUID();
        await tx.cmsSite.create({
          data: {
            ...t,
            id: cmsSiteId,
            name: "Synthetic",
            baseUrl: "https://native.invalid",
            locales: ["en"],
            defaultLocale: "en",
            routes: { article: { en: "/blog/{slug}/" } },
            createdBy: p.owner.userId,
          },
        });
        await tx.cmsEntry.create({
          data: {
            ...t,
            id: entryId,
            type: "article",
            locale: "en",
            translationGroupId: randomUUID(),
            slug: "post",
            createdBy: p.owner.userId,
          },
        });
        await tx.cmsRevision.create({
          data: {
            ...t,
            id: revisionId,
            entryId,
            number: 1,
            slug: "post",
            title: "Synthetic",
            excerpt: "",
            body: { schema: "orbit-doc", version: 1, blocks: [] },
            fields: {},
            seo: {},
            authorIds: [],
            termIds: [],
            contentHash: "b".repeat(64),
            bodyHash: "c".repeat(64),
            wordCount: 0,
            createdBy: p.owner.userId,
          },
        });
        await tx.cmsEntry.update({
          where: { id: entryId },
          data: {
            status: "published",
            publishedRevisionId: revisionId,
            firstPublishedAt: new Date(),
            lastPublishedAt: new Date(),
          },
        });
        await tx.cmsEntrySite.create({
          data: { ...t, entryId, siteId: cmsSiteId },
        });
        await tx.cmsPublication.create({
          data: {
            ...t,
            id: randomUUID(),
            entryId,
            revisionId,
            siteId: cmsSiteId,
            action: "publish",
            status: "visible",
            visibleAt: new Date(),
            scheduledAt: new Date(),
            idempotencyKey: randomUUID().replaceAll("-", "").padEnd(64, "0"),
            createdBy: p.owner.userId,
          },
        });
      });
      await other.run(async (tx) => {
        await tx.projectModule.create({
          data: {
            workspaceId: other.workspaceId,
            projectId: other.projectId,
            moduleId: "analytics",
            enabled: true,
            moduleVersion: "1",
            changedBy: other.owner.userId,
          },
        });
        foreignSiteId = (
          await createSite(tx, other.owner, {
            name: "Other tenant",
            allowedOrigins: ["https://other.invalid"],
          })
        ).id;
      });
    });
    beforeEach(() => {
      fake.calls = [];
      fake.hook = null;
      fake.noGoals = false;
    });
    afterAll(async () => {
      setEntitlementsResolver(undefined);
      await app?.close();
      await p?.cleanup();
      await other?.cleanup();
      await closeDatabase();
      vi.unstubAllEnvs();
    });
    it("reads native campaign facts through Marketing/Social and preserves Ads cost unavailability", async () => {
      for (const module of ["marketing", "social", "ads"]) {
        const r = await p.call(
          module === "ads" ? "editor" : "viewer",
          "GET",
          `/${module}/website-analytics${query()}`,
        );
        expect(r.statusCode, r.body).toBe(200);
        expect(r.json()).toMatchObject({
          source: "orbit-native",
          metrics: {
            sessions: 4,
            visitors: null,
            conversions: 2,
            revenue: [{ currency: "EUR", revenueMicros: 25000000 }],
          },
        });
        if (module === "ads") expect(r.json().performance.roas).toBeNull();
      }
      expect(
        fake.calls.every((c) => c.input.filters.campaign === "spring"),
      ).toBe(true);
      expect(
        (await p.call("viewer", "GET", `/ads/website-analytics${query()}`))
          .statusCode,
      ).toBe(403);
    });
    it("keeps missing-goal conversions, converted sessions and revenue unavailable", async () => {
      fake.noGoals = true;
      const response = await p.call(
        "viewer",
        "GET",
        `/marketing/website-analytics${query()}`,
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().metrics).toMatchObject({
        sessions: 4,
        conversions: null,
        convertedSessions: null,
        revenue: null,
      });
    });
    it("rejects consumer and provider role revocation and foreign site IDs", async () => {
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { marketing: "none" },
      });
      expect([403, 404]).toContain(
        (
          await p.call(
            "viewer",
            "GET",
            `/marketing/website-analytics${query()}`,
          )
        ).statusCode,
      );
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { marketing: null, analytics: null, social: null },
      });
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { analytics: "none" },
      });
      expect([403, 404]).toContain(
        (
          await p.call(
            "viewer",
            "GET",
            `/marketing/website-analytics${query()}`,
          )
        ).statusCode,
      );
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { marketing: null, analytics: null, social: null },
      });
      const r = await p.call(
        "owner",
        "GET",
        `/marketing/website-analytics${query().replace(siteId, foreignSiteId)}`,
      );
      expect(r.statusCode).toBe(403);
      expect(fake.calls).toHaveLength(0);
    });
    it("does not release facts after entitlement or consumer-role revocation during a read", async () => {
      fake.hook = async () => {
        granted = false;
      };
      expect(
        (await p.call("viewer", "GET", `/social/website-analytics${query()}`))
          .statusCode,
      ).toBe(403);
      granted = true;
      fake.hook = async () => {
        await setMemberModuleRoles(p.owner, p.viewer.userId, {
          roles: { social: "none" },
        });
      };
      expect(
        (await p.call("viewer", "GET", `/social/website-analytics${query()}`))
          .statusCode,
      ).toBe(404);
      await setMemberModuleRoles(p.owner, p.viewer.userId, {
        roles: { marketing: null, analytics: null, social: null },
      });
    });
    it("withholds a native report when the Core binding revision changes during independent I/O", async () => {
      const original = await p.run((tx) =>
        entity(tx, p.owner, "analytics_sites", siteId),
      );
      fake.hook = async () => {
        await p.run((tx) =>
          tx.entity.update({
            where: { id: siteId },
            data: { data: { ...(original.data as object), configVersion: 2 } },
          }),
        );
      };
      try {
        const response = await p.call(
          "viewer",
          "GET",
          `/social/website-analytics${query()}`,
        );
        expect(response.statusCode, response.body).toBe(409);
      } finally {
        await p.run((tx) =>
          tx.entity.update({
            where: { id: siteId },
            data: { data: original.data! },
          }),
        );
      }
    });
    it("keeps Matomo imported campaigns working and rejects revoked connection state", async () => {
      await expect(
        readWebsiteAnalytics(
          { ...p.viewer, moduleRoles: { marketing: "none" } },
          { provider: "matomo", connectionId, siteId: "17" },
          {
            startDate: "2026-12-01",
            endDate: "2026-12-02",
            campaign: "spring",
          },
        ),
      ).rejects.toMatchObject({ status: 403 });
      const q = query()
        .replace(
          "provider=native",
          `provider=matomo&connectionId=${connectionId}`,
        )
        .replace(siteId, "17");
      const r = await p.call(
        "viewer",
        "GET",
        `/marketing/website-analytics${q}`,
      );
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toMatchObject({
        source: "matomo",
        metrics: { sessions: 3, visitors: null, conversions: null },
      });
      await p.run(async (tx) => {
        const row = await entity(tx, p.owner, "connectors", connectionId);
        await update(tx, p.owner, row, {
          ...(row.data as object),
          status: "error",
        });
      });
      expect(
        (await p.call("viewer", "GET", `/marketing/website-analytics${q}`))
          .statusCode,
      ).toBe(403);
    });
    it("validates protected native SEO settings and stores a genuine null-connection goal identity", async () => {
      const binding = { provider: "native", siteId };
      expect(
        (
          await p.call(
            "viewer",
            "PATCH",
            `/seo/websites/${websiteId}/intelligence/settings`,
            { analytics: binding },
          )
        ).statusCode,
      ).toBe(403);
      const saved = await p.call(
        "owner",
        "PATCH",
        `/seo/websites/${websiteId}/intelligence/settings`,
        { analytics: binding },
      );
      expect(saved.statusCode, saved.body).toBe(200);
      const input = {
        externalGoalId: `${fake.goalId}:1`,
        label: "Registrations",
        category: "registration" as const,
      };
      const one = await p.run((tx) =>
        saveSeoOutcomeGoal(tx, p.owner, websiteId, input),
      );
      const two = await p.run((tx) =>
        saveSeoOutcomeGoal(tx, p.owner, websiteId, input),
      );
      expect(one.id).toBe(two.id);
      const row = await p.run((tx) =>
        tx.seoConversionGoalMapping.findFirst({ where: { id: one.id } }),
      );
      expect(row).toMatchObject({
        provider: "native",
        connectionId: null,
        siteId,
      });
      const response = await p.call(
        "viewer",
        "GET",
        `/seo/websites/${websiteId}/analytics?startDate=2026-12-01&endDate=2026-12-02`,
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().analytics).toMatchObject({
        source: "native",
        visits: 4,
        conversions: 2,
      });
      expect(response.json().searchConsole.clicks).toBeNull();
      expect(fake.calls.at(-1).input.filters.source).toBe("organic_search");
    });
    it("withholds SEO facts when the selected native site changes during its independent read", async () => {
      fake.hook = async () => {
        await p.run((tx) =>
          tx.seoWebsiteIntelligence.update({
            where: {
              workspaceId_projectId_websiteId: {
                workspaceId: p.workspaceId,
                projectId: p.projectId,
                websiteId,
              },
            },
            data: {
              settings: {
                analytics: { provider: "native", siteId: foreignSiteId },
              },
            },
          }),
        );
      };
      try {
        const response = await p.call(
          "viewer",
          "GET",
          `/seo/websites/${websiteId}/analytics?startDate=2026-12-01&endDate=2026-12-02`,
        );
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json().analytics).toMatchObject({
          state: "permission_denied",
          visits: null,
          conversions: null,
        });
      } finally {
        await p.run((tx) =>
          tx.seoWebsiteIntelligence.update({
            where: {
              workspaceId_projectId_websiteId: {
                workspaceId: p.workspaceId,
                projectId: p.projectId,
                websiteId,
              },
            },
            data: { settings: { analytics: { provider: "native", siteId } } },
          }),
        );
      }
    });
    it("derives CMS page identity only from the scoped live publication and rejects arbitrary URLs", async () => {
      const r = await p.call(
        "viewer",
        "GET",
        `/cms/articles/${entryId}/analytics${query()}`,
      );
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().article.url).toBe("https://native.invalid/blog/post/");
      expect(fake.calls[0].input.filters.page).toBe(
        "https://native.invalid/blog/post/",
      );
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            `/cms/articles/${entryId}/analytics${query()}&page=https%3A%2F%2Fother.invalid%2F`,
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            `/cms/articles/${randomUUID()}/analytics${query()}`,
          )
        ).statusCode,
      ).toBe(404);
    });
  },
);
