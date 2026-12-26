import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { buildServer } from "../../server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../../platform/entitlements/entitlements.ts";
import { data } from "../../shared.ts";
import { createSite, SITE_KIND } from "./service.ts";
import {
  pilotOutcomes,
  shiftPilotDate,
} from "./production-acceptance-contract.ts";
import {
  acceptanceRunKind,
  assertCurrentProductionAcceptance,
  verifyProductionAcceptance,
} from "./production-acceptance.ts";

const fake = vi.hoisted(() => ({
  nowCovered: true,
  nativeCount: 100,
  converted: 1,
  connectionId: "00000000-0000-4000-8000-000000000022",
  goals: [] as Array<{ id: string; match: string }>,
}));
const timezone = "Europe/Berlin";
const startDate = "2026-01-01";
const endDate = "2026-01-14";
const period = {
  startDate,
  endDate,
  timezone,
  start: "2025-12-31T23:00:00.000Z",
  end: "2026-01-14T23:00:00.000Z",
};
const paid = [{ currency: "EUR", amountMinor: "899", minorUnitExponent: 2 }];
const dataset = () => ({
  kind: "marketing",
  id: fake.connectionId,
  connectionId: fake.connectionId,
  externalSiteId: "2",
  timezone,
  metricDefinition: "matomo-marketing-reports-v1",
});
const sourceThrough = "2026-01-15T12:00:00.000Z";
const observed = { status: "observed", reasons: [], missingDays: [] };
const dayRecords = Array.from({ length: 14 }, (_, index) => ({
  date: shiftPilotDate(startDate, index),
  status: "observed",
  reasons: [],
  observedEvents: 16,
  acceptedEvents: 16,
  duplicateEvents: 0,
  rejectedRequests: 0,
  processedEvents: 16,
  quarantinedEvents: 0,
  retryAttempts: 0,
  unmappedBusinessConversions: 0,
  pendingEvents: 0,
  periodQuarantinedEvents: 0,
  derivedPending: 0,
  missingSessionIdentity: 0,
  missingVisitorIdentity: 0,
  collectorMinutesChecked: 1440,
  workerMinutesChecked: 1440,
  expectedMinutes: 1440,
}));
vi.mock("./production-acceptance-sources.ts", () => ({
  listSavedMatomoDatasets: async () => ({ datasets: [dataset()] }),
  readAnalyticsDataQuality: async () => ({
    source: "orbit-native",
    metricDefinition: "orbit-native-v2",
    qualityDefinition: "orbit-data-quality-v1",
    period,
    dataThrough: sourceThrough,
    quality: observed,
    days: dayRecords,
    collector: { state: fake.nowCovered ? "healthy" : "unknown" },
    worker: { state: "healthy" },
    queue: { pending: 0, quarantined: 0, derivedPending: 0 },
    watermarks: { occurredAt: sourceThrough },
    configuration: { stale: false, disabled: false },
  }),
  readPilotComparisons: async (_scope: unknown, siteId: string) => {
    const row = (key: string, native: number, matomo: number) => ({
      key,
      label: key,
      native,
      matomo,
      dimension: "metric",
      unit: "count",
      status: key === "sessions" ? "non_comparable" : "comparable",
      reasons: key === "sessions" ? ["SESSION_DEFINITIONS_UNVERIFIED"] : [],
      delta: null,
    });
    return ["all", "organic_search"].map((segment) => ({
      source: "orbit-native-vs-matomo",
      metricDefinition: "orbit-provider-comparison-v2",
      segment,
      site: { id: siteId, timezone },
      period: {
        startDate,
        endDate,
        nativeTimezone: timezone,
        matomoTimezone: timezone,
        nativeStart: period.start,
        matomoStart: period.start,
        nativeEnd: period.end,
        matomoEnd: period.end,
      },
      native: {
        metricDefinition: "orbit-native-v2",
        dataThrough: sourceThrough,
        quality: observed,
      },
      matomo: {
        dataset: dataset(),
        dataThrough: sourceThrough,
        lastCheckedAt: sourceThrough,
        quality: observed,
      },
      rows: [
        row("sessions", fake.nativeCount, 100),
        row("pageviews", 100, 100),
      ],
      timeSeries: dayRecords.map(({ date }) => ({
        date,
        sessions: row("sessions", 8, 8),
        pageviews: row("pageviews", 8, 8),
      })),
    }));
  },
  readAnalyticsGoals: async () => ({
    goals: fake.goals.map((goal) => ({
      ...goal,
      revision: 1,
      name: goal.match,
      enabled: true,
      requireServer: true,
      kind: "business",
      classification: "macro",
    })),
  }),
  readAnalyticsConversions: async (
    _scope: unknown,
    _id: unknown,
    query: { outcomeKind: string },
  ) => ({
    goals: [
      {
        goalId: fake.goals.find((goal) => goal.match === query.outcomeKind)?.id,
        goalRevision: 1,
        measurement: { goalMatches: fake.converted },
      },
    ],
    conversionBreakdown: {
      bySource: { server_confirmed: fake.converted },
      grossPaidByCurrency:
        query.outcomeKind === "payment_completed" ? paid : [],
    },
    quality: observed,
    dataThrough: sourceThrough,
  }),
}));

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "AP05 production acceptance evidence lifecycle",
  () => {
    let server: Awaited<ReturnType<typeof buildServer>>;
    let project: AdsProject;
    let foreign: AdsProject;
    let siteId: string;
    let path: string;
    beforeAll(async () => {
      vi.stubEnv("ORBIT_ANALYTICS", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["analytics"]),
      }));
      server = await buildServer();
      project = await createAdsProject({ app: server, enabled: false });
      foreign = await createAdsProject({ app: server, enabled: false });
      for (const p of [project, foreign]) {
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
      }
      const site = await project.run((tx) =>
        createSite(tx, project.owner, {
          name: "AP05 synthetic site",
          allowedOrigins: ["https://ap05.invalid"],
          timezone,
          enabled: true,
          consentRequired: true,
        }),
      );
      siteId = site.id;
      path = `/analytics/sites/${siteId}/production-acceptance`;
      fake.goals = pilotOutcomes.map((match) => ({ id: randomUUID(), match }));
    });
    afterAll(async () => {
      await foreign?.cleanup();
      await project?.cleanup();
      await server?.close();
      setEntitlementsResolver();
      vi.unstubAllEnvs();
      await closeDatabase();
    });

    it("fails closed, records revisioned stored comparisons, revalidates Go and retains archived evidence", async () => {
      const config = {
        action: "start",
        version: 1,
        dataset: {
          datasetKind: "marketing",
          connectionId: fake.connectionId,
          externalSiteId: "2",
          timezone,
        },
        release: { orbit: "a".repeat(40), familyPlan: "b".repeat(40) },
        pilotReadinessSha256: "c".repeat(64),
        sessionScope: {
          evidenceSha256: "d".repeat(64),
          matchedConsentCohort: true,
          matchedSessionRules: true,
          matchedPageAndSegmentScope: true,
        },
      };
      expect(
        (await project.call("viewer", "PUT", path, config)).statusCode,
      ).toBe(403);
      expect((await foreign.call("owner", "GET", path)).statusCode).toBe(404);
      fake.nowCovered = false;
      expect(
        (await project.call("owner", "PUT", path, config)).json(),
      ).toMatchObject({
        error: { code: "ANALYTICS_AP05_MONITORING_NOT_READY" },
      });
      fake.nowCovered = true;
      const started = (await project.call("owner", "PUT", path, config)).json();
      expect(started).toMatchObject({
        configured: true,
        latest: null,
        version: 2,
      });
      expect(
        (await project.call("owner", "POST", `${path}/run`)).json(),
      ).toEqual({ run: null });

      // Seed a completed, synthetic observation window in the isolated fixture.
      await project.run(async (tx) => {
        const site = await tx.entity.findUniqueOrThrow({
          where: { id: siteId },
        });
        expect(site.kind).toBe(SITE_KIND);
        const state = data(site);
        await tx.entity.update({
          where: { id: siteId },
          data: {
            data: {
              ...state,
              productionAcceptance: {
                ...state.productionAcceptance,
                startDate,
              },
            },
          },
        });
      });
      const reconciled = await project.call(
        "owner",
        "POST",
        `${path}/reconciliation`,
        {
          version: 2,
          startDate,
          endDate,
          sourceEvidenceSha256: "e".repeat(64),
          grossPaidByCurrency: paid,
          outcomes: Object.fromEntries(
            fake.goals.map((goal) => [
              goal.match,
              { goalId: goal.id, goalRevision: 1, eligibleCount: 1 },
            ]),
          ),
        },
      );
      expect(reconciled.statusCode).toBe(200);
      const run = async () => {
        const response = await project.call("owner", "POST", `${path}/run`);
        expect(response.statusCode).toBe(200);
        return response.json().run;
      };
      const [first, repeated] = await Promise.all([run(), run()]);
      expect(repeated).toEqual(first);
      expect(first).toMatchObject({
        ready: true,
        startDate,
        endDate,
        blockers: [],
      });
      expect((await run()).fingerprint).toBe(first.fingerprint);
      const count = () =>
        project.run((tx) =>
          tx.entity.count({
            where: { projectId: project.projectId, kind: acceptanceRunKind },
          }),
        );
      expect(await count()).toBe(1);
      await expect(
        verifyProductionAcceptance(project.owner, siteId, first.fingerprint),
      ).resolves.toMatchObject({ siteVersion: 3 });

      fake.nativeCount = 106;
      await expect(
        verifyProductionAcceptance(project.owner, siteId, first.fingerprint),
      ).rejects.toMatchObject({ code: "ANALYTICS_AP05_EVIDENCE_CHANGED" });
      expect(await run()).toMatchObject({ ready: false });
      await expect(
        project.run((tx) =>
          assertCurrentProductionAcceptance(
            tx,
            project.owner,
            siteId,
            first.fingerprint,
          ),
        ),
      ).rejects.toMatchObject({ code: "ANALYTICS_AP05_EVIDENCE_CHANGED" });
      fake.nativeCount = 100;
      expect(await run()).toMatchObject({
        fingerprint: first.fingerprint,
        revision: 3,
      });
      expect(await count()).toBe(3);

      const paused = (
        await project.call("owner", "PUT", path, {
          action: "pause",
          version: 3,
        })
      ).json();
      expect(paused).toMatchObject({
        pilot: { active: false },
        latest: { ready: false },
      });
      const archive = (
        await project.call(
          "viewer",
          "GET",
          `${path}?fingerprint=${first.fingerprint}`,
        )
      ).json();
      expect(archive.archived).toMatchObject({
        fingerprint: first.fingerprint,
        ready: true,
      });
    });
  },
);
