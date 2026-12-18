import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { createIssuesProject } from "../../../tests/support/issues-project.ts";
import { executeCapability } from "../../platform/agents/capabilities.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import { buildServer } from "../../server.ts";
import { audit, create, data, encrypt, entity, update } from "../../shared.ts";
import {
  loadSeoOutcomeAnalytics,
  readSeoOutcomeAccess,
} from "./strategy-analytics.ts";
import {
  strategyAnalyticsOperations,
  strategyAnalyticsReadTools,
} from "./strategy-analytics-tools.ts";

import { loadStrategyDashboard } from "./strategy-dashboard.ts";

const property = vi.hoisted(() => ({
  active: true,
  list: vi.fn(),
}));
vi.mock("./providers.ts", async (original) => {
  const real = await original<typeof import("./providers.ts")>();
  return {
    ...real,
    requireSeoProvider(id: string) {
      return {
        ...real.requireSeoProvider(id),
        preparePropertyListing: async () => async () => {
          property.list();
          return property.active
            ? [
                {
                  externalId: "sc-domain:outcome.example.org",
                  label: "Fixture property",
                },
              ]
            : [];
        },
        preparePerformance: async () =>
          Object.assign(
            async () => {
              throw new Error("Unexpected request for live GSC metrics");
            },
            { cacheKey: "test-property-proof" },
          ),
      };
    },
  };
});

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "AP03 organic outcome analytics",
  () => {
    let membership: AdsProject;
    let independent: Awaited<ReturnType<typeof createIssuesProject>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let connectionId: string;
    const websiteId = randomUUID();
    const site = "https://outcome.example.org/";
    const page = site + "tools/calendar";
    const analyticsOnlyPage = site + "resources/tool-overview";
    const startDate = "2026-03-28";
    const endDate = "2026-03-29";
    const period = { startDate, endDate };
    const base = `/seo/websites/${websiteId}/analytics`;
    const query = "?startDate=" + startDate + "&endDate=" + endDate;
    const input = {
      externalGoalId: "42",
      label: "Fixture registrations",
      category: "registration",
      entryUrl: page,
    };

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_MARKETING", "true");
      vi.stubEnv("ORBIT_CONNECTIONS_CUTOVER", "");
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
      app = await buildServer();
      membership = await createAdsProject({
        app,
        name: "Synthetic SEO outcome",
        enabled: false,
      });
      independent = await createIssuesProject({ modules: ["seo"] });
      await membership.run(async (tx) => {
        const { workspaceId, projectId, userId } = membership.owner;
        const tenant = { workspaceId, projectId };
        await tx.projectModule.createMany({
          data: ["seo", "marketing"].map((moduleId) => ({
            ...tenant,
            moduleId,
            enabled: true,
            moduleVersion: "1.0.0",
            changedBy: userId,
          })),
        });
        connectionId = (
          await create(tx, membership.owner, "connectors", {
            name: "Synthetic analytics",
            provider: "matomo",
            siteId: 17,
            status: "read_verified",
            encryptedCredential: encrypt(
              "synthetic analytics token",
              process.env.CREDENTIAL_KEY!,
            ),
          })
        ).id;
        await tx.seoWebsite.create({
          data: { ...tenant, id: websiteId, name: "Outcome", url: site },
        });
        await tx.seoWebsiteIntelligence.create({
          data: {
            ...tenant,
            websiteId,
            settings: { matomo: { connectionId, siteId: 17 } },
            updatedBy: userId,
          },
        });
        const identity = {
          ...tenant,
          websiteId,
          provider: "google-search-console",
          bindingId: randomUUID(),
        };
        await tx.seoWebsiteProperty.create({
          data: {
            ...identity,
            connectionId: randomUUID(),
            propertyId: "sc-domain:outcome.example.org",
          },
        });
        const fetchedAt = new Date();
        await tx.seoPerformanceDaily.createMany({
          data: [
            {
              ...identity,
              fetchedAt,
              day: startDate,
              clicks: 9,
              impressions: 90,
              position: 4,
            },
            {
              ...identity,
              fetchedAt,
              day: endDate,
              clicks: 8,
              impressions: 80,
              position: 5,
            },
          ],
        });
        await tx.seoSnapshot.create({
          data: {
            ...identity,
            fetchedAt,
            kind: "page",
            key: startDate + ":" + endDate,
            value: [
              { keys: [page], clicks: 12, impressions: 90 },
              ...Array.from({ length: 14 }, (_, index) => ({
                keys: [site + "search-page-" + index],
                clicks: 4,
                impressions: 10,
              })),
              { keys: [page + "?email=private"], clicks: 81, impressions: 12 },
              {
                keys: ["https://out-of-property.example/"],
                clicks: 40,
                impressions: 90,
              },
            ],
          },
        });
        await create(tx, membership.owner, "matomo_schedules", {
          connectorId: connectionId,
          siteId: 17,
          enabled: true,
          organicSearch: true,
          siteTimezone: "Europe/Berlin",
          currency: "EUR",
          methods: ["VisitsSummary.get"],
          organicGoalTracking: {
            since: startDate,
            goals: [
              { id: 42, name: "Signup" },
              { id: 43, name: "Calendar tool" },
            ],
          },
        });
        for (const [index, date] of [startDate, endDate].entries()) {
          const base = {
            source: "matomo",
            connectorId: connectionId,
            siteId: 17,
            timezone: "Europe/Berlin",
            currency: "EUR",
            segment: "organic_search",
            synthetic: false,
            date,
            providerFetchedAt: fetchedAt.toISOString(),
          };
          const metric = (
            method: string,
            patch: Record<string, unknown>,
            id?: number,
          ) =>
            create(tx, membership.owner, "metrics", {
              ...base,
              reportMethod: method,
              accountId: `${connectionId}:site:17:report:${method}:goal:${id ?? "all"}:segment:organic_search`,
              ...(id ? { goalId: id } : {}),
              ...patch,
            });
          await metric("VisitsSummary.get", { sessions: index ? 10 : 40 });
          await metric("VisitsSummary.get", { segment: "all", sessions: 9999 });
          await metric("VisitsSummary.get", { siteId: 99, sessions: 9999 });
          await metric("VisitsSummary.get", {
            timezone: "UTC",
            sessions: 9999,
          });
          await metric("Actions.get", { pageviews: index ? 30 : 80 });
          await metric("Goals.get", {
            conversions: index ? 1 : 6,
            convertedSessions: index ? 1 : 4,
            goalsConfigured: true,
          });
          await metric(
            "Goals.get",
            {
              conversions: index ? 1 : 4,
              convertedSessions: index ? 1 : 2,
              goalsConfigured: true,
            },
            42,
          );
          if (!index)
            await metric(
              "Goals.get",
              { conversions: 0, convertedSessions: 0, goalsConfigured: true },
              43,
            );
          await metric("Actions.getEntryPageUrls", {
            campaign: page,
            entryVisits: index ? 3 : 6,
          });
          await metric("Actions.getEntryPageUrls", {
            campaign: analyticsOnlyPage,
            entryVisits: 1,
          });
          await audit(
            tx,
            membership.owner,
            "matomo.report_imported",
            connectionId,
            {
              method: "Actions.getEntryPageUrls",
              date,
              siteId: 17,
              timezone: "Europe/Berlin",
              currency: "EUR",
              segment: "organic_search",
            },
          );
        }
      });
    });

    afterAll(async () => {
      await membership?.cleanup();
      await independent?.cleanup();
      await app?.close();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("persists only approved site goals and keeps visit, click and event counts distinct", async () => {
      const result = await membership.call("viewer", "GET", base + "/goals");
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({
        source: "matomo",
        options: [
          { externalGoalId: "42", label: "Signup" },
          { externalGoalId: "43", label: "Calendar tool" },
        ],
        mappings: [],
      });
      const refused = await membership.call(
        "viewer",
        "POST",
        base + "/goals",
        input,
      );
      expect(refused.statusCode).toBe(403);
      expect(
        (
          await membership.call("owner", "POST", base + "/goals", {
            ...input,
            externalGoalId: "44",
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await membership.call("owner", "POST", base + "/goals", {
            ...input,
            entryUrl: "https://outside.example/",
          })
        ).statusCode,
      ).toBe(400);
      const saved = await membership.call(
        "owner",
        "POST",
        base + "/goals",
        input,
      );
      expect(saved.statusCode).toBe(200);
      const goalId = saved.json().id;
      expect(
        (await membership.call("owner", "POST", base + "/goals", input)).json()
          .id,
      ).toBe(goalId);
      expect(
        (
          await membership.call("owner", "POST", base + "/goals", {
            ...input,
            externalGoalId: "43",
            label: "Fixture free tool",
            category: "free_tool",
          })
        ).statusCode,
      ).toBe(200);

      const response = await membership.call(
        "viewer",
        "GET",
        base + query + "&page=" + encodeURIComponent(page),
      );
      expect(response.statusCode).toBe(200);
      const payload = response.json();
      expect(payload.searchConsole).toMatchObject({
        clicks: 17,
        impressions: 170,
        timezone: "America/Los_Angeles",
        period,
        pageCoverage: "returned_rows",
        coverage: { importedDays: 2, missingDays: [] },
      });
      expect(payload.analytics).toMatchObject({
        visits: 50,
        conversions: 7,
        conversionRate: 0.1,
        timezone: "Europe/Berlin",
        period,
        attribution: "organic_search_visit",
        pageCoverage: { importedDays: 2 },
      });
      expect(payload.landingPages).toEqual([
        {
          url: page,
          googleClicks: 12,
          googleImpressions: 90,
          organicEntryVisits: 9,
        },
      ]);
      expect(payload.goals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            state: "complete",
            mapping: expect.objectContaining({
              id: goalId,
              category: "registration",
              entryUrl: page,
            }),
            convertedVisits: 3,
            conversions: 5,
            visits: 50,
            rate: 0.06,
          }),
          expect.objectContaining({
            state: "partial",
            mapping: expect.objectContaining({ category: "free_tool" }),
            convertedVisits: 0,
            conversions: 0,
            visits: 40,
            rate: null,
            coverage: {
              expectedDays: 2,
              importedDays: 1,
              missingDays: [endDate],
            },
          }),
        ]),
      );
      expect(payload.warnings).toContain("SEO_GOAL_ENTRY_URL_REFERENCE_ONLY");
      expect(JSON.stringify(payload)).not.toContain("private");
      const oneDay = await loadSeoOutcomeAnalytics(
        membership.owner,
        websiteId,
        {
          startDate,
          endDate: startDate,
          page,
        },
      );
      expect(oneDay.searchConsole).toMatchObject({
        clicks: 9,
        pageCoverage: "not_imported",
      });
      expect(oneDay.landingPages).toEqual([
        {
          url: page,
          googleClicks: null,
          googleImpressions: null,
          organicEntryVisits: 6,
        },
      ]);
      expect(oneDay.analytics.visits).toBe(40);
      const joined = await loadSeoOutcomeAnalytics(
        membership.owner,
        websiteId,
        period,
      );
      expect(joined.landingPages).toHaveLength(12);
      expect(joined.landingPages).toContainEqual({
        url: analyticsOnlyPage,
        googleClicks: null,
        googleImpressions: null,
        organicEntryVisits: 2,
      });
      await expect(
        loadSeoOutcomeAnalytics(independent.owner, websiteId, period),
      ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
      expect(
        await independent.run((tx) => tx.seoConversionGoalMapping.count()),
      ).toBe(0);
    });

    it("shows imported GSC totals with coverage after a single property check", async () => {
      const at = new Date("2026-04-04T20:00:00Z");
      const dashboard = async (searchTotals: "complete" | "observed") => {
        const { widgets } = await loadStrategyDashboard(
          membership.viewer,
          websiteId,
          7,
          { at, searchTotals },
        );
        return widgets.find(({ id }) => id === "organic-performance");
      };

      property.list.mockClear();
      expect(await dashboard("observed")).toMatchObject({
        value: 17,
        status: "limited",
        asOf: endDate,
        coverage: { importedDays: 2, expectedDays: 7 },
        items: [{ label: "Impressions", value: 170 }],
      });
      expect(property.list).toHaveBeenCalledTimes(1);

      expect(await dashboard("complete")).toMatchObject({
        value: null,
        status: "unavailable",
      });

      property.active = false;
      try {
        expect(await dashboard("observed")).toMatchObject({
          value: null,
          status: "unavailable",
          items: [],
        });
      } finally {
        property.active = true;
      }
    });

    it("keeps an empty import window unavailable", async () => {
      const { widgets } = await loadStrategyDashboard(
        membership.viewer,
        websiteId,
        7,
        { at: new Date("2026-04-12T20:00:00Z"), searchTotals: "observed" },
      );
      expect(
        widgets.find(({ id }) => id === "organic-performance"),
      ).toMatchObject({
        value: null,
        status: "unavailable",
      });
    });

    it("retains measurement separation when the other source loses access", async () => {
      property.active = false;
      try {
        const result = await loadSeoOutcomeAnalytics(
          membership.viewer,
          websiteId,
          period,
        );
        expect(result.searchConsole).toMatchObject({
          state: "permission_denied",
          clicks: null,
        });
        expect(result.analytics).toMatchObject({ visits: 50 });
      } finally {
        property.active = true;
      }
      const edit = async (state: string) =>
        membership.run(async (tx) => {
          const row = await entity(
            tx,
            membership.owner,
            "connectors",
            connectionId,
          );
          await update(tx, membership.owner, row, {
            ...data(row),
            status: state,
          });
        });
      await edit("configured");
      try {
        const result = await loadSeoOutcomeAnalytics(
          membership.viewer,
          websiteId,
          period,
        );
        expect(result.searchConsole.clicks).toBe(17);
        expect(result.analytics.visits).toBeNull();
        expect(result.goals).toEqual([]);
        expect(
          (await membership.call("viewer", "GET", base + "/goals")).json(),
        ).toMatchObject({
          mappings: [],
          options: [],
        });
      } finally {
        await edit("read_verified");
      }
    });

    it("requires a currently permitted source before exposing stored analytics access", async () => {
      const current = await loadSeoOutcomeAnalytics(
        membership.owner,
        websiteId,
        period,
      );
      const access = () =>
        membership.run((tx) =>
          readSeoOutcomeAccess(tx, membership.owner, websiteId),
        );
      expect(await access()).toEqual({
        accessKey: current.analytics.comparisonKey,
        timezone: "Europe/Berlin",
      });
      const receipt = await membership.run(async (tx) => {
        const connector = await entity(
          tx,
          membership.owner,
          "connectors",
          connectionId,
        );
        return audit(
          tx,
          membership.owner,
          "matomo.report_failed",
          connectionId,
          {
            siteId: 17,
            segment: "organic_search",
            method: "VisitsSummary.get",
            connectorVersion: connector.version,
            code: "MATOMO_PERMISSION_DENIED",
          },
        );
      });
      try {
        expect(await access()).toBeNull();
      } finally {
        await membership.run(async (tx) => {
          const connector = await entity(
            tx,
            membership.owner,
            "connectors",
            connectionId,
          );
          await update(tx, membership.owner, connector, {
            ...data(connector),
            status: "read_verified",
          });
        });
      }
      expect(receipt.action).toBe("matomo.report_failed");
      expect(await access()).not.toBeNull();
    });

    it("shares the read capability and requires approval before an agent changes mapping", async () => {
      const run = (
        tool: (typeof strategyAnalyticsReadTools)[number],
        scope: Scope,
        args: unknown,
      ) =>
        executeCapability(
          tool,
          {
            scope,
            runId: "outcome-test",
            conversationId: "outcome-test",
            callIndex: 1,
          },
          args,
        );
      const read = strategyAnalyticsReadTools[0]!;
      const write = strategyAnalyticsOperations[0]!.tool;
      const result = await run(read, membership.viewer, {
        websiteId,
        ...period,
      });
      expect(result.output).toMatchObject({
        result: { analytics: { visits: 50 } },
      });
      const label = "Approved registration revision";
      const proposed = await run(write, membership.owner, {
        websiteId,
        ...input,
        label,
        idempotencyKey: "approve-goal",
      });
      const { actionRequestId } = proposed.output as {
        actionRequestId: string;
      };
      expect(
        await membership.run((tx) =>
          tx.seoConversionGoalMapping.count({ where: { label } }),
        ),
      ).toBe(0);
      await membership.run(async (tx) => {
        const row = await entity(
          tx,
          membership.owner,
          "action_requests",
          actionRequestId,
        );
        await decideActionRequest(tx, membership.owner, actionRequestId, {
          version: row.version,
          packageHash: data(row).packageHash,
          decision: "approve",
        });
      });
      expect(
        await membership.run((tx) =>
          tx.seoConversionGoalMapping.count({ where: { label } }),
        ),
      ).toBe(1);
      const approved = await membership.run((tx) =>
        tx.seoConversionGoalMapping.findFirstOrThrow({ where: { label } }),
      );
      const archive = await app.inject({
        method: "DELETE",
        url: `/api/projects/${membership.projectId}${base}/goals/${approved.id}`,
        headers: {
          origin: process.env.APP_ORIGIN,
          cookie: membership.cookies.owner,
        },
      });
      expect(archive.statusCode).toBe(200);
      expect(archive.json()).toMatchObject({ archived: true, id: approved.id });
      const readAfterArchive = await run(read, membership.viewer, {
        websiteId,
        ...period,
      });
      expect(readAfterArchive.output).toMatchObject({
        result: {
          analytics: { visits: 50 },
          goals: [
            expect.objectContaining({
              mapping: expect.objectContaining({ externalGoalId: "43" }),
            }),
          ],
        },
      });
    });
  },
);
