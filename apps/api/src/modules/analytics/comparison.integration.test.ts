import { randomBytes, randomUUID } from "node:crypto";
import {
  beforeAll,
  afterAll,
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
} from "../../platform/entitlements/entitlements.ts";
import { createSite } from "./service.ts";
import { DomainError } from "../../shared.ts";
const fake = vi.hoisted(() => ({
  site: null as any,
  spec: null as any,
  sourceVersion: 1,
  sourceAllowed: true,
  hook: null as null | (() => void),
  grant: true,
  supersededAcceptance: false,
  acceptance: null as null | {
    siteVersion: number;
    fingerprint: string;
    startDate: string;
    endDate: string;
  },
}));
vi.mock("./imports.ts", async (original) => ({
  ...(await original<any>()),
  authorizedImportBinding: async () => {
    if (!fake.sourceAllowed)
      throw new DomainError("ANALYTICS_IMPORT_SOURCE_REVOKED", 403);
    return {
      spec: fake.spec,
      revision: 1,
      sourceVersion: fake.sourceVersion,
      targetConfigVersion: 1,
      fingerprint: "source-" + fake.sourceVersion,
    };
  },
}));
vi.mock("./store.ts", () => ({
  analyticsReportStore: () => ({
    getSite: async () => fake.site,
    close: async () => {},
    readHistory: async (_scope: any, q: any) => ({
      totalRows: q.report === "daily" ? 7 : 0,
      rows:
        q.report !== "daily"
          ? []
          : Array.from({ length: 7 }, (_, i) => ({
              date: `2026-12-0${i + 1}`,
              report: "daily",
              reportMethod: "VisitsSummary.get",
              segment: "all",
              timezone: "UTC",
              metricDefinition: "matomo-v1",
              rowKey: "day-" + i,
              correctionVersion: 1,
              contentHash: "source-" + i,
              metrics: { pageviews: 4, sessions: 2, visitors: 2 },
              sourceReceivedAt: "2026-12-08T01:00:00Z",
              sourceUpdatedAt: "2026-12-08T01:00:00Z",
              complete: true,
              limitations: [],
            })),
    }),
    readConversions: async (_scope: any, q: any) => {
      fake.hook?.();
      return {
        source: "orbit-native",
        metricDefinition: "orbit-native-v1",
        period: {
          startDate: q.startDate,
          endDate: q.endDate,
          timezone: "UTC",
          start: q.startDate + "T00:00:00Z",
          end: new Date(Date.parse(q.endDate) + 86400000).toISOString(),
        },
        metrics: { pageviews: 5, sessions: 2, visitors: 2, conversions: null },
        goals: [],
        rows: [],
        dataThrough: q.startDate + "T20:00:00Z",
        quality: {
          status: "partial",
          reasons: ["OBSERVATION_COVERAGE_UNKNOWN"],
          coverage: { totalEvents: 5 },
          missingDays: [],
        },
      };
    },
  }),
  analyticsProvisionStore: () => ({}),
  analyticsImportStore: () => ({}),
}));
vi.mock("./production-acceptance.ts", async (original) => ({
  ...(await original<any>()),
  assertCurrentProductionAcceptance: async () => {
    if (fake.supersededAcceptance)
      throw new DomainError("ANALYTICS_AP05_EVIDENCE_CHANGED", 409);
  },
  verifyProductionAcceptance: async () => {
    if (!fake.acceptance)
      throw new DomainError("ANALYTICS_PRODUCTION_ACCEPTANCE_CHANGED", 409);
    return fake.acceptance;
  },
}));
vi.mock("../../platform/analytics/providers.ts", async (original) => ({
  ...(await original<any>()),
  canReadWebsiteAnalytics: async () => fake.sourceAllowed,
  readWebsiteAnalytics: async (_scope: any, binding: any, request: any) => ({
    source: binding.provider === "native" ? "orbit-native" : "matomo",
    binding,
    metricDefinition:
      request.conversionDefinition === "orbit-conversions-v2"
        ? "orbit-native-v2"
        : "fixture",
    conversionDefinition: request.conversionDefinition,
    dataThrough: null,
    quality: { status: "partial", reasons: ["OBSERVATION_COVERAGE_UNKNOWN"] },
  }),
}));
describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "provider comparison and explicit selection",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>,
      p: AdsProject,
      siteId: string;
    const query =
      "?importId=00000000-0000-4000-8000-000000000001&startDate=2026-12-01&endDate=2026-12-07";
    beforeAll(async () => {
      vi.stubEnv("ORBIT_ANALYTICS", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(fake.grant ? ["analytics"] : []),
      }));
      app = await buildServer();
      p = await createAdsProject({ app, enabled: false });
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
      const site = await p.run((tx) =>
        createSite(tx, p.owner, {
          name: "Synthetic comparison",
          allowedOrigins: ["https://compare.invalid"],
          timezone: "UTC",
          enabled: true,
        }),
      );
      siteId = site.id;
      fake.site = {
        ...site,
        workspaceId: p.workspaceId,
        projectId: p.projectId,
        configVersion: 1,
        validUntil: new Date(Date.now() + 3600000),
      };
      fake.spec = {
        id: "00000000-0000-4000-8000-000000000001",
        connectionId: randomUUID(),
        externalSiteId: "2",
        metricDefinition: "matomo-v1",
        timezone: "UTC",
        startDate: "2026-12-01",
        endDate: "2026-12-07",
        goalMappings: [],
        reports: ["daily"],
        targetConfigVersion: 1,
      };
    });
    beforeEach(() => {
      fake.grant = true;
      fake.sourceAllowed = true;
      fake.hook = null;
      fake.sourceVersion = 1;
      fake.acceptance = null;
      fake.supersededAcceptance = false;
      vi.stubEnv("ANALYTICS_AP05_REQUIRED_SITE_ID", undefined);
    });
    afterAll(async () => {
      await p?.cleanup();
      await app?.close();
      setEntitlementsResolver();
      vi.unstubAllEnvs();
      await closeDatabase();
    });
    const path = (suffix: string) => `/analytics/sites/${siteId}/${suffix}`;
    it("returns seven closed daily pairs with honest scope and no automatic selection", async () => {
      const response = await p.call(
        "viewer",
        "GET",
        path("comparison") + query,
      );
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        source: "orbit-native-vs-matomo",
        gate: {
          minimumWindowMet: true,
          observedComparableDays: 7,
          providerSwitchApproved: false,
        },
        days: expect.arrayContaining([
          expect.objectContaining({
            delta: {
              pageviews: { absolute: 1, relative: 0.25 },
              sessions: { absolute: 0, relative: 0 },
              visitors: { absolute: 0, relative: 0 },
              conversions: null,
            },
          }),
        ]),
      });
      expect(
        (await p.call("viewer", "GET", path("provider-selection"))).json()
          .selection,
      ).toBeNull();
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            path("primary-report") + "?startDate=2026-12-01&endDate=2026-12-07",
          )
        ).statusCode,
      ).toBe(409);
    });
    it("requires owner, current reviewed fingerprint and seven days before native primary selection", async () => {
      const state = (
        await p.call("owner", "GET", path("provider-selection"))
      ).json();
      const selection = { provider: "native", siteId };
      expect(
        (
          await p.call("viewer", "PUT", path("provider-selection"), {
            version: state.version,
            selection,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await p.call("owner", "PUT", path("provider-selection"), {
            version: state.version,
            selection,
          })
        ).statusCode,
      ).toBe(409);
      const six = (
        await p.call(
          "owner",
          "GET",
          path("comparison") +
            query.replace("endDate=2026-12-07", "endDate=2026-12-06"),
        )
      ).json();
      const review = {
        importId: fake.spec.id,
        startDate: "2026-12-01",
        endDate: "2026-12-06",
        fingerprint: six.fingerprint,
        acknowledged: true,
      };
      expect(
        (
          await p.call("owner", "PUT", path("provider-selection"), {
            version: state.version,
            selection,
            review,
          })
        ).statusCode,
      ).toBe(409);
      const seven = (
        await p.call("owner", "GET", path("comparison") + query)
      ).json();
      review.endDate = "2026-12-07";
      review.fingerprint = "0".repeat(64);
      expect(
        (
          await p.call("owner", "PUT", path("provider-selection"), {
            version: state.version,
            selection,
            review,
          })
        ).statusCode,
      ).toBe(409);
      review.fingerprint = seven.fingerprint;
      const selected = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        { version: state.version, selection, review },
      );
      expect(selected.statusCode).toBe(200);
      expect(selected.json().selection).toEqual(selection);
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            path("primary-report") + "?startDate=2026-12-01&endDate=2026-12-07",
          )
        ).json().source,
      ).toBe("orbit-native");
    });
    it("allows explicit authorized Matomo rollback without disabling tracking and fences stale writes", async () => {
      const state = (
        await p.call("owner", "GET", path("provider-selection"))
      ).json();
      const selection = {
        provider: "matomo",
        connectionId: fake.spec.connectionId,
        siteId: "2",
      };
      expect(
        (
          await p.call("owner", "PUT", path("provider-selection"), {
            version: state.version - 1,
            selection,
          })
        ).statusCode,
      ).toBe(409);
      fake.sourceAllowed = false;
      expect(
        (
          await p.call("owner", "PUT", path("provider-selection"), {
            version: state.version,
            selection,
          })
        ).statusCode,
      ).toBe(403);
      fake.sourceAllowed = true;
      const selected = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        { version: state.version, selection },
      );
      expect(selected.statusCode).toBe(200);
      expect(fake.site.enabled).toBe(true);
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            path("primary-report") + "?startDate=2026-12-01&endDate=2026-12-07",
          )
        ).json().source,
      ).toBe("matomo");
    });
    it("requires current AP05 evidence for a protected site while preserving the explicit rollback", async () => {
      vi.stubEnv("ANALYTICS_AP05_REQUIRED_SITE_ID", siteId.toUpperCase());
      const state = (
        await p.call("owner", "GET", path("provider-selection"))
      ).json();
      expect(state.acceptanceRequired).toBe(true);
      const legacy = (
        await p.call("owner", "GET", path("comparison") + query)
      ).json();
      const request = {
        version: state.version,
        selection: { provider: "native", siteId },
      };
      const rejected = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        {
          ...request,
          review: {
            importId: fake.spec.id,
            startDate: "2026-12-01",
            endDate: "2026-12-07",
            fingerprint: legacy.fingerprint,
            acknowledged: true,
          },
        },
      );
      expect(rejected.statusCode).toBe(409);
      expect(rejected.body).toContain(
        "ANALYTICS_PRODUCTION_ACCEPTANCE_REQUIRED",
      );

      const fingerprint = "a".repeat(64);
      const approval = {
        ...request,
        productionAcceptance: { fingerprint, acknowledged: true },
      };
      const missing = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        approval,
      );
      expect(missing.statusCode).toBe(409);
      fake.acceptance = {
        siteVersion: state.version - 1,
        fingerprint,
        startDate: "2026-12-10",
        endDate: "2026-12-23",
      };
      const stale = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        approval,
      );
      expect(stale.statusCode).toBe(409);
      expect(stale.body).toContain("ANALYTICS_PRODUCTION_ACCEPTANCE_CHANGED");

      fake.acceptance.siteVersion = state.version;
      fake.acceptance.fingerprint = "b".repeat(64);
      const revised = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        approval,
      );
      expect(revised.statusCode).toBe(409);
      fake.acceptance.fingerprint = fingerprint;
      fake.supersededAcceptance = true;
      const superseded = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        approval,
      );
      expect(superseded.statusCode).toBe(409);
      expect(superseded.body).toContain("ANALYTICS_AP05_EVIDENCE_CHANGED");
      fake.supersededAcceptance = false;
      const selected = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        approval,
      );
      expect(selected.statusCode).toBe(200);
      expect(selected.json()).toMatchObject({
        selection: request.selection,
        review: {
          kind: "production-acceptance",
          metricDefinition: "orbit-native-v2",
          conversionDefinition: "orbit-conversions-v2",
          fingerprint,
        },
      });
      const report = await p.call(
        "viewer",
        "GET",
        path("primary-report") + "?startDate=2026-12-10&endDate=2026-12-23",
      );
      expect(report.statusCode).toBe(200);
      expect(report.json()).toMatchObject({
        source: "orbit-native",
        metricDefinition: "orbit-native-v2",
        conversionDefinition: "orbit-conversions-v2",
      });
      const rollback = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        {
          version: selected.json().version,
          selection: null,
        },
      );
      expect(rollback.statusCode).toBe(200);
      expect(rollback.json()).toMatchObject({ selection: null, review: null });
    });
    it("rejects a legacy decision when the site becomes protected during the review", async () => {
      const current = (
        await p.call("owner", "GET", path("provider-selection"))
      ).json();
      const comparison = (
        await p.call("owner", "GET", path("comparison") + query)
      ).json();
      fake.hook = () => vi.stubEnv("ANALYTICS_AP05_REQUIRED_SITE_ID", siteId);
      const response = await p.call(
        "owner",
        "PUT",
        path("provider-selection"),
        {
          version: current.version,
          selection: { provider: "native", siteId },
          review: {
            importId: fake.spec.id,
            startDate: "2026-12-01",
            endDate: "2026-12-07",
            fingerprint: comparison.fingerprint,
            acknowledged: true,
          },
        },
      );
      expect(response.statusCode).toBe(409);
      expect(response.body).toContain(
        "ANALYTICS_PRODUCTION_ACCEPTANCE_REQUIRED",
      );
    });
    it("withholds changed source bindings and revoked entitlements during independent reads", async () => {
      fake.hook = () => {
        fake.sourceVersion = 2;
      };
      const changed = await p.call("viewer", "GET", path("comparison") + query);
      expect(changed.statusCode).toBe(409);
      expect(changed.body).not.toContain('"days"');
      fake.hook = () => {
        fake.grant = false;
      };
      const revoked = await p.call("viewer", "GET", path("comparison") + query);
      expect(revoked.statusCode).toBe(403);
      expect(revoked.body).not.toContain('"days"');
    });
    it("rejects foreign sites and unbounded comparison inputs", async () => {
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            `/analytics/sites/${randomUUID()}/comparison` + query,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            path("comparison") + query + "&workspaceId=spoof",
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await p.call(
            "viewer",
            "GET",
            path("comparison") +
              query.replace("endDate=2026-12-07", "endDate=2027-01-01"),
          )
        ).statusCode,
      ).toBe(400);
    });
  },
);
