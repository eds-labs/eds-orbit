import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import {
  registeredJobs,
  registeredTools,
} from "../../platform/modules/contributions.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
import { buildServer } from "../../server.ts";
import { data, entity } from "../../shared.ts";
import { digestTerms, rankContext } from "./competitive-store.ts";
import { shiftSeoDay } from "./intelligence-store.ts";
import { strategyScheduler } from "./strategy-automation.ts";
import {
  assessmentPeriods,
  completedSearchDay,
  searchCalendar,
} from "./strategy-evidence.ts";
import { DATAFORSEO } from "./provider/index.ts";

const access = vi.hoisted(() => ({ deniedUserId: "" }));

vi.mock("./providers.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./providers.ts")>();
  return {
    ...actual,
    requireSeoProvider: (id: string) => ({
      ...actual.requireSeoProvider(id),
      preparePropertyListing:
        async (_tx: unknown, scope: { userId: string }) => async () =>
          access.deniedUserId === scope.userId
            ? []
            : [
                {
                  externalId: "sc-domain:strategy.example.org",
                  label: "Fixture site",
                },
                {
                  externalId: "https://strategy.example.org/child/",
                  label: "Overlapping prefix",
                },
              ],
      preparePerformance: async () =>
        Object.assign(
          async () => {
            throw new Error("AP03 tests must use imported GSC facts");
          },
          { cacheKey: "synthetic-strategy-key" },
        ),
    }),
  };
});

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "AP03 strategy retains authorized outcomes and milestones",
  () => {
    const base = "/seo/strategy";
    const websiteId = randomUUID();
    const keywordId = randomUUID();
    const bindingId = randomUUID();
    const recommendationId = randomUUID();
    const end = completedSearchDay();
    const start = shiftSeoDay(end, -4);
    let app: Awaited<ReturnType<typeof buildServer>>;
    let project: AdsProject;
    let other: AdsProject;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_WORK", "true");
      vi.stubEnv("ORBIT_CMS", "false");
      vi.stubEnv("ORBIT_NOTIFICATIONS", "true");
      vi.stubEnv("ORBIT_PROACTIVE", "false");
      app = await buildServer();
      project = await createAdsProject({
        app,
        name: "Synthetic Strategy",
        enabled: false,
      });
      other = await createAdsProject({
        app,
        name: "Separate SEO Strategy",
        enabled: false,
      });
      for (const fixture of [project, other]) {
        await fixture.run((tx) =>
          tx.projectModule.createMany({
            data: ["seo", "work"].map((moduleId) => ({
              workspaceId: fixture.workspaceId,
              projectId: fixture.projectId,
              moduleId,
              moduleVersion: "1",
              enabled: true,
              changedBy: fixture.owner.userId,
            })),
          }),
        );
      }
      const tenant = {
        workspaceId: project.workspaceId,
        projectId: project.projectId,
      };
      const target = { ...tenant, websiteId };
      const identity = {
        ...target,
        provider: "google-search-console",
        bindingId,
      };
      await project.run(async (tx) => {
        await tx.seoWebsite.create({
          data: {
            ...tenant,
            id: websiteId,
            name: "Strategy website",
            url: "https://strategy.example.org/",
          },
        });
        await tx.seoWebsiteProperty.create({
          data: {
            ...identity,
            connectionId: randomUUID(),
            propertyId: "sc-domain:strategy.example.org",
          },
        });
        await tx.seoPerformanceDaily.createMany({
          data: Array.from({ length: 5 }, (_, i) => ({
            ...identity,
            day: shiftSeoDay(start, i),
            clicks: 10 + i,
            impressions: 100 + i,
            position: 11,
            fetchedAt: new Date(),
          })),
        });
        await tx.seoRecommendation.create({
          data: {
            ...identity,
            id: recommendationId,
            key: "synthetic",
            priority: "high",
            category: "quick_win",
            status: "new",
            source: "rule",
            ruleVersion: "fixture",
            confidence: "high",
            message: "Synthetic evidence",
            evidence: {},
            startDate: start,
            endDate: end,
            detectedAt: new Date(),
            lastDetectedAt: new Date(),
          },
        });
        const keyword = "shared calendar";
        await tx.seoKeyword.create({
          data: {
            ...target,
            id: keywordId,
            keyword,
            normalized: keyword,
            country: "DE",
            language: "de",
            stage: "tracked",
            status: "active",
            tags: [],
            landingPages: ["https://strategy.example.org/mapped"],
          },
        });
        const terms = {
          keywordId,
          country: "DE",
          language: "de",
          engine: "google",
          device: "mobile",
          depth: 20,
          intervalHours: 24,
          competitorIds: [],
        } as const;
        const context = rankContext({ ...terms, competitorIds: [] });
        const track = await tx.seoRankTracking.create({
          data: {
            ...target,
            keywordId,
            ownerId: project.owner.userId,
            terms,
            contextKey: digestTerms(context),
          },
        });
        await tx.seoRankObservation.create({
          data: {
            ...target,
            trackingId: track.id,
            researchId: randomUUID(),
            contextKey: digestTerms([
              DATAFORSEO,
              keyword,
              "strategy.example.org",
              context,
            ]),
            keyword,
            observedAt: new Date(end + "T12:00:00Z"),
            position: 8,
            payload: {},
          },
        });
      });
    });

    afterAll(async () => {
      await other?.cleanup();
      await project?.cleanup();
      await app?.close();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("measures two scopes, respects gaps, and protects targets across project and role", async () => {
      const current = {
        websiteId,
        title: "Increase search clicks",
        metric: "organic_clicks",
        scopeKind: "website",
        startDate: start,
        endDate: end,
        baseline: 20,
        target: 100,
        ownerUserId: project.editor.userId,
      };
      expect(
        (await project.call("viewer", "POST", base + "/goals", current))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await project.call("owner", "POST", base + "/goals", {
            ...current,
            ownerUserId: other.owner.userId,
          })
        ).statusCode,
      ).toBe(422);
      const created = await project.call(
        "owner",
        "POST",
        base + "/goals",
        current,
      );
      expect(created.statusCode, created.body).toBe(200);
      const id = created.json().goal.id;
      const measured = await project.call(
        "viewer",
        "GET",
        base + "/goals/" + id,
      );
      expect(measured.json(), measured.body).toMatchObject({
        goal: {
          currentValue: 60,
          progress: 50,
          quality: "ready",
          ownerUserId: project.editor.userId,
        },
      });
      const abroad = await other.call("owner", "GET", base + "/goals/" + id);
      expect(abroad.statusCode).toBe(404);

      const ranked = await project.call("owner", "POST", base + "/goals", {
        ...current,
        title: "Improve mobile rank",
        metric: "rank",
        scopeKind: "keyword",
        keywordId,
        baseline: 18,
        target: 8,
      });
      const rankRead = await project.call(
        "viewer",
        "GET",
        base + "/goals/" + ranked.json().goal.id,
      );
      expect(rankRead.json(), rankRead.body).toMatchObject({
        goal: { currentValue: 8, progress: 100 },
      });

      const landing = await project.call("owner", "POST", base + "/goals", {
        ...current,
        title: "Rank a specific landing page",
        metric: "rank",
        scopeKind: "landing_page",
        landingUrl: "https://strategy.example.org/mapped",
        baseline: 18,
        target: 8,
      });
      const landingRead = await project.call(
        "viewer",
        "GET",
        base + "/goals/" + landing.json().goal.id,
      );
      expect(landingRead.json()).toMatchObject({
        goal: { currentValue: null, progress: null },
      });

      const partial = await project.call("owner", "POST", base + "/goals", {
        ...current,
        title: "Partially retained facts",
        startDate: shiftSeoDay(start, -1),
      });
      const progress = await project.call(
        "viewer",
        "GET",
        base + "/goals/" + partial.json().goal.id,
      );
      expect(progress.json()).toMatchObject({
        goal: { currentValue: 60, quality: "limited", progress: null },
      });
    });

    it("deduplicates equivalent Search Console properties and refuses overlapping totals", async () => {
      const fixtureIds = [randomUUID(), randomUUID()];
      const createBinding = (id: string, propertyId: string, path: string) =>
        project.run(async (tx) => {
          const tenant = {
            workspaceId: project.workspaceId,
            projectId: project.projectId,
          };
          await tx.seoWebsite.create({
            data: {
              ...tenant,
              id,
              name: "Additional website",
              url: "https://strategy.example.org/" + path,
            },
          });
          const identity = {
            ...tenant,
            websiteId: id,
            bindingId: randomUUID(),
            provider: "google-search-console",
          };
          await tx.seoWebsiteProperty.create({
            data: { ...identity, connectionId: randomUUID(), propertyId },
          });
          await tx.seoPerformanceDaily.createMany({
            data: Array.from({ length: 5 }, (_, i) => ({
              ...identity,
              day: shiftSeoDay(start, i),
              clicks: 10 + i,
              impressions: 100 + i,
              position: 11,
              fetchedAt: new Date(),
            })),
          });
        });
      try {
        await createBinding(
          fixtureIds[0]!,
          "sc-domain:strategy.example.org",
          "other/",
        );
        const created = await project.call("owner", "POST", base + "/goals", {
          title: "Project-wide clicks",
          metric: "organic_clicks",
          scopeKind: "project",
          startDate: start,
          endDate: end,
          baseline: 20,
          target: 100,
        });
        expect(created.statusCode, created.body).toBe(200);
        const path = base + "/goals/" + created.json().goal.id;
        const matching = await project.call("viewer", "GET", path);
        expect(matching.json()).toMatchObject({
          goal: { currentValue: 60, quality: "ready" },
        });
        await createBinding(
          fixtureIds[1]!,
          "https://strategy.example.org/child/",
          "child/",
        );
        const overlapping = await project.call("viewer", "GET", path);
        expect(overlapping.json()).toMatchObject({
          goal: { currentValue: null, progress: null, quality: "limited" },
        });
      } finally {
        await project.run((tx) =>
          tx.seoWebsite.updateMany({
            where: { id: { in: fixtureIds } },
            data: { archivedAt: new Date() },
          }),
        );
      }
    });

    it("excludes the implementation day in the evidence source calendar", () => {
      const earlyUtc = new Date("2026-03-16T00:30:00Z");
      const assessment = {
        metric: "organic_clicks" as const,
        beforeStart: "2026-03-15",
        beforeEnd: "2026-03-15",
        afterStart: "2026-03-17",
        afterEnd: "2026-03-17",
      };
      expect(assessmentPeriods(assessment, earlyUtc, "UTC")).toBeTruthy();
      expect(() =>
        assessmentPeriods(assessment, earlyUtc, searchCalendar),
      ).toThrow(/SEO_MEASURE_PERIODS_NOT_COMPARABLE/);
    });

    it("dedupes recommendation and approval, links Work, and compares disjoint windows", async () => {
      const payload = {
        websiteId,
        title: "Optimize site search visibility",
        kind: "metadata",
        recommendationId,
        expectedEffect: "More organic clicks",
      };
      const created = await project.call(
        "owner",
        "POST",
        base + "/measures",
        payload,
      );
      expect(created.statusCode, created.body).toBe(200);
      const measure = created.json().measure;
      expect(
        (
          await project.call("owner", "POST", base + "/measures", payload)
        ).json().measure.id,
      ).toBe(measure.id);
      const path = base + "/measures/" + measure.id;
      const proposal = await project.call(
        "owner",
        "POST",
        path + "/task-proposal",
        {},
      );
      expect(proposal.statusCode, proposal.body).toBe(200);
      const pending = proposal.json();
      expect(pending).toMatchObject({ status: "pending", taskId: null });
      expect(
        (
          await project.call("owner", "POST", path + "/task-proposal", {})
        ).json(),
      ).toEqual(pending);
      await project.run(async (tx) => {
        const ready = await entity(
          tx,
          project.owner,
          "action_requests",
          pending.actionRequestId,
        );
        await decideActionRequest(tx, project.owner, ready.id, {
          version: ready.version,
          packageHash: data(ready).packageHash,
          decision: "approve",
        });
      });
      const linked = await project.call("owner", "GET", path);
      expect(linked.json()).toMatchObject({
        measure: {
          status: "planned",
          taskId: expect.any(String),
          taskComplete: false,
        },
      });
      expect(
        (
          await project.call("owner", "POST", path + "/task-proposal", {})
        ).json().status,
      ).toBe("linked");
      const during = shiftSeoDay(start, 2);
      const implemented = await project.call("owner", "PATCH", path, {
        status: "implemented",
        implementedAt: during + "T12:00:00.000Z",
      });
      expect(implemented.json(), implemented.body).toMatchObject({
        measure: { status: "implemented" },
      });
      const assessment = {
        metric: "organic_clicks",
        beforeStart: start,
        beforeEnd: shiftSeoDay(start, 1),
        afterStart: shiftSeoDay(end, -1),
        afterEnd: end,
      };
      expect(
        (
          await project.call("owner", "POST", path + "/assessments", {
            ...assessment,
            beforeEnd: during,
          })
        ).statusCode,
      ).toBe(422);
      const evaluated = await project.call(
        "owner",
        "POST",
        path + "/assessments",
        assessment,
      );
      expect(evaluated.json(), evaluated.body).toMatchObject({
        measure: {
          status: "evaluated",
          events: expect.arrayContaining([
            expect.objectContaining({
              kind: "assessment",
              evidence: expect.objectContaining({
                comparable: true,
                delta: 6,
                interpretation: "observed_change",
              }),
            }),
          ]),
        },
      });
      access.deniedUserId = project.viewer.userId;
      try {
        const denied = await project.call("viewer", "GET", path);
        expect(denied.json()).toMatchObject({
          measure: {
            events: expect.arrayContaining([
              expect.objectContaining({
                kind: "assessment",
                evidence: expect.objectContaining({
                  restricted: true,
                  delta: null,
                  comparable: false,
                  before: expect.objectContaining({ value: null }),
                  after: expect.objectContaining({ value: null }),
                }),
              }),
            ]),
          },
        });
        const retained = await project.call("owner", "GET", path);
        expect(
          retained
            .json()
            .measure.events.find(
              ({ kind }: { kind: string }) => kind === "assessment",
            ).evidence.delta,
        ).toBe(6);
      } finally {
        access.deniedUserId = "";
      }
      const retry = await project.call(
        "owner",
        "POST",
        path + "/assessments",
        assessment,
      );
      expect(
        retry
          .json()
          .measure.events.filter(
            ({ kind }: { kind: string }) => kind === "assessment",
          ),
      ).toHaveLength(1);
    });

    it("runs a due zero-spend report exactly once through the registered worker handler", async () => {
      const input = {
        websiteId,
        kind: "daily_summary",
        enabled: true,
        notification: false,
        intervalHours: 12,
        minimumImpact: 1,
      };
      const submit = await project.call(
        "owner",
        "PUT",
        base + "/automations",
        input,
      );
      expect(submit.statusCode, submit.body).toBe(200);
      const anchor = submit.json().automation;
      expect(
        (
          await project.call("owner", "PUT", base + "/automations", input)
        ).json().automation.nextRunAt,
      ).toBe(anchor.nextRunAt);
      const at = new Date(anchor.nextRunAt);
      const first = await project.run((tx) =>
        strategyScheduler.sweep(tx, project.owner, at),
      );
      const second = await project.run((tx) =>
        strategyScheduler.sweep(tx, project.owner, at),
      );
      expect([first.queued, second.queued]).toEqual([1, 0]);
      const row = await project.run((tx) =>
        tx.entity.findFirstOrThrow({
          where: {
            projectId: project.projectId,
            kind: "jobs",
            data: { path: ["resourceId"], equals: anchor.id },
          },
        }),
      );
      const handler = registeredJobs().get("seo_strategy")!.handler;
      const ctx = {
        scope: project.owner,
        jobId: row.id,
        job: data(row),
        executionMode: "test" as const,
      };
      await project.run((tx) =>
        tx.seoRankTracking.updateMany({
          where: { websiteId },
          data: { lastErrorCode: "SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED" },
        }),
      );
      await handler(ctx);
      await handler(ctx);
      expect(
        await project.run((tx) =>
          tx.entity.count({
            where: {
              projectId: project.projectId,
              kind: "exceptions",
              data: {
                path: ["code"],
                equals: "SEO_STRATEGY_PROVIDER_UNAVAILABLE",
              },
            },
          }),
        ),
      ).toBe(1);
      expect(
        await userScoped(project.owner, (tx) =>
          tx.notification.count({
            where: {
              projectId: project.projectId,
              kind: "seo_strategy_provider",
              userId: project.owner.userId,
            },
          }),
        ),
      ).toBe(1);
      const reports = await project.call(
        "viewer",
        "GET",
        base + "/reports?websiteId=" + websiteId,
      );
      expect(reports.json().items).toHaveLength(1);
      expect(reports.json().items[0]).toMatchObject({
        kind: "daily_summary",
        evidence: {
          items: expect.arrayContaining([
            expect.objectContaining({ label: "Active goals" }),
          ]),
          asOf: anchor.nextRunAt,
          providerFailed: true,
        },
      });
      const dash = await project.call(
        "viewer",
        "GET",
        base + "/dashboard?websiteId=" + websiteId,
      );
      expect(dash.json().widgets).toHaveLength(12);
      expect(
        dash
          .json()
          .widgets.find(({ id }: { id: string }) => id === "provider-usage"),
      ).toMatchObject({ value: null, status: "unavailable" });
      await project.call("owner", "PUT", base + "/automations", {
        ...input,
        enabled: false,
      });
      await project.call("owner", "PUT", base + "/automations", input);
      expect(await handler(ctx)).toMatchObject({ status: "canceled" });
      expect(
        registeredTools().some(
          ({ name }) => name === "seo_strategy_measure_assess_propose",
        ),
      ).toBe(true);
    });
  },
);
