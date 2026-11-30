import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { authDb, closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { data, DomainError } from "../../shared.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import {
  seoIntelligenceOperations,
  seoIntelligenceReadTools,
} from "./intelligence-tools.ts";
import { getSeoHistory } from "./intelligence-reads.ts";
import { seoJob } from "./intelligence-jobs.ts";
import {
  cancelSeoRun,
  requestSeoRun,
  seoScheduler,
  takeSeoProviderQuota,
} from "./intelligence-queue.ts";
import {
  purgeSeoHistory,
  seoDailyRetentionCutoff,
  shiftSeoDay,
} from "./intelligence-store.ts";
import { seoSettings, seoSettingsPatch } from "./intelligence-contract.ts";
import { resolveSeoPeriods, seoReportInput } from "./report-contract.ts";
import { readSeoReport } from "./report-service.ts";
import { aggregateSeoDays, syncWindows } from "./intelligence-sync.ts";
import type { SeoPerformanceInput } from "./provider/types.ts";

const fixture = vi.hoisted(() => ({
  access: true,
  dates: [] as Array<{ startDate: string; endDate: string }>,
  requests: 0,
  failAt: 0,
  analysis: false,
  denyPages: false,
  total: 1,
}));
const provider = "google-search-console";
const hostname = "seo-import-" + randomUUID() + ".example.invalid";
const propertyId = "sc-domain:" + hostname;
const baseUrl = "https://" + hostname + "/";
vi.mock("./providers.ts", async (original) => {
  const real = await original<typeof import("./providers.ts")>();
  return {
    ...real,
    requireSeoProvider(id: string) {
      return {
        ...real.requireSeoProvider(id),
        preparePropertyListing: async () => async () =>
          fixture.access ? [{ externalId: propertyId, label: "fixture" }] : [],
        preparePerformance: async (
          _tx: unknown,
          _scope: unknown,
          input: SeoPerformanceInput,
        ) =>
          Object.assign(
            async () => {
              if (input.dimension === "date") {
                fixture.requests++;
                fixture.dates.push(input);
                if (fixture.failAt === fixture.requests)
                  throw new DomainError("SEO_GOOGLE_UNAVAILABLE", 503);
                return {
                  rows: [
                    {
                      keys: [input.startDate],
                      clicks: fixture.total,
                      impressions: 10,
                      ctr: fixture.total / 10,
                      position: 5,
                    },
                  ],
                };
              }
              if (fixture.denyPages)
                throw new DomainError("SEO_GOOGLE_AUTH_REQUIRED", 401);
              if (
                fixture.analysis &&
                (input.dimension === "page" || input.dimension == null)
              ) {
                return {
                  rows: [
                    {
                      keys: input.dimension ? [baseUrl + "guide/"] : [],
                      clicks: 10,
                      impressions: 1000,
                      ctr: 0.01,
                      position: 11,
                    },
                    ...(input.dimension
                      ? [
                          {
                            keys: [baseUrl + "another/"],
                            clicks: 5,
                            impressions: 400,
                            ctr: 0.0125,
                            position: 12,
                          },
                        ]
                      : []),
                  ],
                };
              }
              return { rows: [] };
            },
            { cacheKey: fixture.denyPages ? "synthetic-refused" : "synthetic" },
          ),
        prepareSitemaps: async () => async () => ({ sitemaps: [] }),
      };
    },
  };
});

vi.mock("./audit-engine.ts", () => ({
  runSeoAudit: async (input: {
    onProgress: (value: {
      checkedUrls: number;
      requests: number;
    }) => Promise<void>;
  }) => {
    await input.onProgress({ checkedUrls: 1, requests: 2 });
    return {
      checkedUrls: 1,
      requests: 2,
      coverage: ["PAGE_LIMIT_REACHED"],
      coverageStatus: "partial",
      analyzedPages: 1,
      findings: [
        {
          code: "TITLE_MISSING",
          severity: "warning",
          source: "crawl",
          url: baseUrl,
          evidence: {},
        },
      ],
    };
  },
}));

describe("SEO sync math", () => {
  it("chunks provider windows and uses impression-weighted position", () => {
    const windows = syncWindows("2026-11-28", 90);
    expect(windows).toHaveLength(4);
    expect(windows[0]).toEqual({
      startDate: "2026-11-01",
      endDate: "2026-11-28",
    });
    expect(windows.at(-1)?.startDate).toBe("2026-08-31");
    expect(aggregateSeoDays([])).toBeNull();
    expect(
      aggregateSeoDays([{ clicks: 0, impressions: 0, position: 0 }]),
    ).toEqual({ clicks: 0, impressions: 0, ctr: 0, position: null });
    expect(
      aggregateSeoDays([
        { clicks: 4, impressions: 10, position: 4 },
        { clicks: 0, impressions: 40, position: 9 },
      ]),
    ).toEqual({ clicks: 4, impressions: 50, ctr: 0.08, position: 8 });
  });

  it("resolves identical-length previous windows across the Pacific New Year boundary", () => {
    const input = seoReportInput.parse({ preset: 7, comparePrevious: true });
    const beforePacificMidnight = resolveSeoPeriods(
      input,
      new Date("2027-01-01T07:59:59Z"),
    );
    const afterPacificMidnight = resolveSeoPeriods(
      input,
      new Date("2027-01-01T08:00:00Z"),
    );
    expect(beforePacificMidnight).toEqual({
      period: { startDate: "2026-12-24", endDate: "2026-12-30" },
      comparisonPeriod: { startDate: "2026-12-17", endDate: "2026-12-23" },
    });
    expect(afterPacificMidnight).toEqual({
      period: { startDate: "2026-12-25", endDate: "2026-12-31" },
      comparisonPeriod: { startDate: "2026-12-18", endDate: "2026-12-24" },
    });
  });

  it("leaves unspecified settings out of a partial patch", () => {
    expect(seoSettingsPatch.parse({ dailySync: true })).toEqual({
      dailySync: true,
    });
    expect(seoSettings.parse({})).toMatchObject({
      keywordRetentionDays: 0,
      crawlEnabled: false,
    });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "SEO durable import",
  () => {
    let project: AdsProject;
    const websiteId = randomUUID();
    const connectionId = randomUUID();
    const bindingId = randomUUID();

    const testNamespace = process.env.QUEUE_NAMESPACE ?? "test";
    beforeEach(() => {
      process.env.QUEUE_NAMESPACE = "seo-" + randomUUID();
    });
    afterEach(() => {
      process.env.QUEUE_NAMESPACE = testNamespace;
    });

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      project = await createAdsProject({
        name: "Synthetic SEO import",
        enabled: false,
      });
      await project.run(async (tx) => {
        const { workspaceId, projectId } = project;
        await tx.projectModule.create({
          data: {
            workspaceId,
            projectId,
            moduleId: "seo",
            enabled: true,
            moduleVersion: "0.1.0",
            changedBy: project.owner.userId,
          },
        });
        await tx.seoWebsite.create({
          data: {
            workspaceId,
            projectId,
            id: websiteId,
            url: baseUrl,
            name: "Synthetic site",
          },
        });
        await tx.seoWebsiteProperty.create({
          data: {
            workspaceId,
            projectId,
            websiteId,
            provider,
            propertyId,
            connectionId,
            bindingId,
          },
        });
      });
    });
    afterAll(async () => {
      await project?.cleanup();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    async function propose(name: string, args: object, scope = project.owner) {
      const { tool } = seoIntelligenceOperations.find(
        ({ tool }) => tool.name === name,
      )!;
      const output = await tool.execute(
        {
          scope,
          runId: randomUUID(),
          conversationId: randomUUID(),
          callIndex: 1,
        },
        { websiteId, idempotencyKey: randomUUID(), ...args },
      );
      return output.output as {
        actionRequestId: string;
        requiresApproval: boolean;
      };
    }

    function approve(id: string, scope = project.owner) {
      return project.run(async (tx) => {
        const row = await tx.entity.findFirstOrThrow({
          where: { id, kind: "action_requests" },
        });
        return decideActionRequest(tx, scope, id, {
          decision: "approve",
          version: row.version,
          packageHash: data(row).packageHash,
        });
      });
    }

    function work(id: string, attempts = 1) {
      return seoJob.handler({
        scope: project.owner,
        jobId: randomUUID(),
        job: { resourceId: id, attempts, maxAttempts: 3 },
        executionMode: "test",
      });
    }

    async function readTool(
      name: string,
      args: object,
      scope = project.viewer,
    ) {
      const tool = seoIntelligenceReadTools.find((tool) => tool.name === name)!;
      const response = await tool.execute(
        {
          scope,
          runId: randomUUID(),
          conversationId: randomUUID(),
          callIndex: 1,
        },
        { websiteId, ...args },
      );
      return tool.outputSchema!.parse(response.output) as {
        result: Record<string, unknown>;
      };
    }

    it("uses one durable job per request, resumes after an upstream failure and exposes observed coverage", async () => {
      const key = randomUUID();
      const request = () =>
        project.run((tx) =>
          requestSeoRun(tx, project.owner, websiteId, {
            action: "sync",
            idempotencyKey: key,
          }),
        );
      const [created, duplicate] = await Promise.all([request(), request()]);
      expect(duplicate.id).toBe(created.id);
      const context = (attempts: number) => ({
        scope: { ...project.owner, userId: "worker" },
        jobId: randomUUID(),
        job: { resourceId: created.id, attempts, maxAttempts: 3 },
        executionMode: "test" as const,
      });
      fixture.failAt = 2;
      await expect(seoJob.handler(context(1))).rejects.toThrow(
        "SEO_GOOGLE_UNAVAILABLE",
      );
      const pending = await project.run((tx) =>
        tx.seoIntelligenceRun.findUniqueOrThrow({ where: { id: created.id } }),
      );
      expect(pending).toMatchObject({
        status: "retry_scheduled",
        progress: { completedWindows: 1, totalWindows: 4 },
      });
      await seoJob.handler(context(2));
      const completed = await project.run((tx) =>
        tx.seoIntelligenceRun.findUniqueOrThrow({ where: { id: created.id } }),
      );
      expect(completed).toMatchObject({
        status: "succeeded",
        progress: { completedWindows: 4, totalWindows: 4 },
      });
      expect(fixture.dates).toHaveLength(5);
      expect(fixture.dates[1]?.startDate).toBe(fixture.dates[2]?.startDate);
      await project.run(async (tx) => {
        expect(
          await tx.seoPerformanceDaily.count({ where: { websiteId } }),
        ).toBe(4);
        expect(
          await tx.seoSnapshot.count({ where: { websiteId, kind: "query" } }),
        ).toBe(0);
      });
      const { period } = resolveSeoPeriods(
        seoReportInput.parse({ preset: 28 }),
      );
      const report = await readSeoReport(project.viewer, "search_performance", {
        ...period,
        websiteId,
        source: "persisted",
      });
      expect(report.rows).toHaveLength(1);
      expect(report.metrics).toBeNull();
      expect(report.partialMetrics).toEqual({
        clicks: 1,
        impressions: 10,
        ctr: 0.1,
        position: 5,
      });
      expect(report.completeness.observedDayCoverage).toBe("partial");
      expect(report.freshness.lastSyncedAt).toBe(
        completed.finishedAt?.toISOString(),
      );
      const compare = await readSeoReport(
        project.viewer,
        "search_performance",
        {
          websiteId,
          startDate: period.startDate,
          endDate: period.startDate,
          compareStartDate: period.endDate,
          compareEndDate: period.endDate,
          source: "persisted",
        },
      );
      expect(compare.metrics).toEqual(report.partialMetrics);
      expect(compare.partialMetrics).toBeNull();
      expect(compare.comparisonMetrics).toBeNull();
      expect(compare.comparisonPartialMetrics).toBeNull();
      expect(compare.completeness).toMatchObject({
        observedDayCoverage: "complete",
        comparisonObservedDayCoverage: "empty",
        comparisonMissingDays: [period.endDate],
      });
      expect(report.freshness).toMatchObject({
        source: "persisted",
        dataThrough: period.startDate,
      });
      expect(report.completeness.missingDays).toHaveLength(27);

      fixture.access = false;
      const refused = await readSeoReport(
        project.viewer,
        "search_performance",
        { ...period, websiteId, source: "persisted" },
      );
      expect(refused.error?.code).toBe("SEO_PROPERTY_NOT_AVAILABLE");
      expect(refused.rows).toEqual([]);
      fixture.access = true;
    });

    it("updates a changed day during rolling synchronization without repeating the historical import", async () => {
      fixture.total = 3;
      try {
        const before = fixture.dates.length;
        const run = await project.run((tx) =>
          requestSeoRun(tx, project.owner, websiteId, { action: "sync" }),
        );
        await work(run.id);
        expect(fixture.dates.slice(before)).toMatchObject([
          resolveSeoPeriods(seoReportInput.parse({ preset: 7 })).period,
        ]);
        const period = resolveSeoPeriods(
          seoReportInput.parse({ preset: 7 }),
        ).period;
        const report = await readSeoReport(
          project.viewer,
          "search_performance",
          { ...period, websiteId, source: "persisted" },
        );
        expect(report.partialMetrics).toMatchObject({
          clicks: 3,
          impressions: 10,
        });
        const repeated = await project.run((tx) =>
          requestSeoRun(tx, project.owner, websiteId, { action: "sync" }),
        );
        await work(repeated.id);
        const count = await project.run((tx) =>
          tx.seoPerformanceDaily.count({
            where: { websiteId, day: period.startDate },
          }),
        );
        expect(count).toBe(1);
      } finally {
        fixture.total = 1;
      }
    });

    it("cancels queued jobs, and a changed binding cannot inherit stored rows", async () => {
      const run = await project.run((tx) =>
        requestSeoRun(tx, project.owner, websiteId, { action: "sync" }),
      );
      await project.run((tx) =>
        cancelSeoRun(tx, project.owner, websiteId, run.id),
      );
      const before = fixture.requests;
      await seoJob.handler({
        scope: project.owner,
        jobId: randomUUID(),
        job: { resourceId: run.id, attempts: 1, maxAttempts: 3 },
        executionMode: "test",
      });
      expect(fixture.requests).toBe(before);
      await project.run((tx) =>
        tx.seoWebsiteProperty.updateMany({
          where: { websiteId },
          data: { bindingId: randomUUID() },
        }),
      );
      const report = await readSeoReport(project.viewer, "search_performance", {
        websiteId,
        source: "persisted",
      });
      expect(report.rows).toEqual([]);
      expect(report.freshness.dataThrough).toBeNull();
      await project.run(async (tx) => {
        expect(
          await tx.seoPerformanceDaily.count({ where: { websiteId } }),
        ).toBe(5);
        await purgeSeoHistory(
          tx,
          project.owner,
          websiteId,
          new Date(Date.now() + 200 * 86_400_000),
        );
        expect(
          await tx.seoPerformanceDaily.count({ where: { websiteId } }),
        ).toBe(0);
      });
    });

    it("creates a single daily schedule job for a saved owner mandate", async () => {
      await project.run((tx) =>
        tx.seoWebsiteIntelligence.create({
          data: {
            workspaceId: project.workspaceId,
            projectId: project.projectId,
            websiteId,
            updatedBy: project.owner.userId,
            settings: { dailySync: true },
          },
        }),
      );
      const at = new Date();
      await project.run((tx) =>
        seoScheduler.sweep(tx, { ...project.owner, userId: "worker" }, at),
      );
      await project.run((tx) =>
        seoScheduler.sweep(tx, { ...project.owner, userId: "worker" }, at),
      );
      await project.run(async (tx) => {
        expect(
          await tx.seoIntelligenceRun.count({
            where: { websiteId, kind: "sync", status: "queued" },
          }),
        ).toBe(1);
      });
    });

    it("stores only owner-authorized background audit results and serves reads without starting work", async () => {
      const request = () =>
        project.run((tx) =>
          requestSeoRun(tx, project.owner, websiteId, { action: "audit" }),
        );
      await expect(request()).rejects.toMatchObject({
        code: "SEO_CRAWL_APPROVAL_REQUIRED",
      });
      await project.run((tx) =>
        tx.seoWebsiteIntelligence.updateMany({
          where: { websiteId },
          data: { settings: { crawlEnabled: true } },
        }),
      );
      const input = { websiteId, limit: 1, severity: "warning" };
      const empty = await readSeoReport(project.viewer, "audit", input);
      expect(empty).toMatchObject({
        status: "ok",
        data: { records: [], lastAnalysisAt: null },
      });
      const proposal = await propose("seo_audit_request", {});
      expect(proposal.requiresApproval).toBe(true);
      expect(
        await project.run((tx) =>
          tx.seoIntelligenceRun.count({
            where: { websiteId, kind: "audit" },
          }),
        ),
      ).toBe(0);
      await expect(
        approve(proposal.actionRequestId, project.viewer),
      ).rejects.toBeDefined();
      await approve(proposal.actionRequestId);
      const run = await project.run((tx) =>
        tx.seoIntelligenceRun.findFirstOrThrow({
          where: { websiteId, kind: "audit" },
        }),
      );
      await work(run.id);
      expect(
        (await readTool("seo_audit_runs_list", { limit: 1 })).result,
      ).toMatchObject({
        items: [{ id: run.id, status: "succeeded" }],
        nextCursor: null,
      });
      expect(
        (await readTool("seo_audit_get", { id: run.id, limit: 1, offset: 0 }))
          .result,
      ).toMatchObject({
        id: run.id,
        result: {
          coverageStatus: "partial",
          analyzedPages: 1,
          findings: [{ code: "TITLE_MISSING" }],
        },
      });
      const saved = await readSeoReport(project.viewer, "audit", input);
      expect(saved.status).toBe("ok");
      expect(saved.data.lastAnalysisAt).not.toBeNull();
      expect(saved.data.auditCoverage).toBe("partial");
      expect(saved.data.records).toMatchObject([
        { code: "TITLE_MISSING", source: "crawl", severity: "warning" },
      ]);
      const filtered = await readSeoReport(project.viewer, "audit", {
        ...input,
        severity: "error",
      });
      expect(filtered.data.records).toEqual([]);
      expect(
        await project.run((tx) =>
          tx.seoIntelligenceRun.count({ where: { websiteId, kind: "audit" } }),
        ),
      ).toBe(1);
    });

    it("executes approved recommendations, paginates evidence, deduplicates and applies a separately approved status change", async () => {
      fixture.analysis = true;
      try {
        await expect(
          propose("seo_recommendations_refresh", {}, project.viewer),
        ).rejects.toBeDefined();
        const refresh = async () => {
          const proposal = await propose("seo_recommendations_refresh", {});
          expect(proposal.requiresApproval).toBe(true);
          const before = await project.run((tx) =>
            tx.seoIntelligenceRun.count({
              where: { websiteId, kind: "recommendations", status: "queued" },
            }),
          );
          expect(before).toBe(0);
          await approve(proposal.actionRequestId);
          const run = await project.run((tx) =>
            tx.seoIntelligenceRun.findFirstOrThrow({
              where: { websiteId, kind: "recommendations", status: "queued" },
            }),
          );
          await work(run.id);
        };
        await refresh();
        const request = {
          websiteId,
          category: "performance",
          recommendationStatus: "open" as const,
          limit: 1,
        };
        const first = await readSeoReport(
          project.viewer,
          "recommendations",
          request,
        );
        expect(first.data.records).toMatchObject([
          {
            status: "open",
            title: expect.any(String),
            description: expect.any(String),
            action: expect.any(String),
            evidence: expect.any(Object),
          },
        ]);
        expect(first.data.lastAnalysisAt).not.toBeNull();
        expect(first.pagination.nextCursor).toBeTruthy();
        const second = await readSeoReport(project.viewer, "recommendations", {
          ...request,
          cursor: first.pagination.nextCursor!,
        });
        const id = first.data.records![0]!.id as string;
        expect(second.data.records?.[0]?.id).not.toBe(id);
        const technical = await readSeoReport(
          project.viewer,
          "recommendations",
          { websiteId, category: "technical" },
        );
        expect(technical.data.records).toMatchObject([{ source: "crawl" }]);
        const ids = () =>
          project.run(async (tx) =>
            (
              await tx.seoRecommendation.findMany({
                where: { websiteId },
                orderBy: { id: "asc" },
                select: { id: true },
              })
            ).map((row) => row.id),
          );
        const before = await ids();
        await refresh();
        expect(await ids()).toEqual(before);
        expect(
          (await readTool("seo_recommendation_get", { id })).result,
        ).toMatchObject({ id, status: "open" });
        const update = await propose("seo_recommendation_update", {
          id,
          status: "accepted",
        });
        expect(
          (await readTool("seo_recommendation_get", { id })).result.status,
        ).toBe("open");
        await approve(update.actionRequestId);
        expect(
          (await readTool("seo_recommendation_get", { id })).result.status,
        ).toBe("accepted");
        expect(
          (
            await readSeoReport(project.viewer, "recommendations", {
              websiteId,
              recommendationStatus: "accepted",
            })
          ).data.records,
        ).toMatchObject([{ id }]);
      } finally {
        fixture.analysis = false;
      }
    });

    it("enforces a shared Redis cost budget per property", async () => {
      const quotaProvider = "fixture-" + randomUUID();
      const property = "sc-domain:quota-" + randomUUID() + ".example.invalid";
      await takeSeoProviderQuota(quotaProvider, property, 44);
      await expect(
        takeSeoProviderQuota(quotaProvider, property, 2),
      ).rejects.toMatchObject({ code: "SEO_PROVIDER_RATE_LIMITED" });
      await takeSeoProviderQuota(quotaProvider, property, 1);
      await expect(
        takeSeoProviderQuota(quotaProvider, property),
      ).rejects.toMatchObject({ code: "SEO_PROVIDER_RATE_LIMITED" });
    });

    it("queues weekly and monthly reports once per calendar slot and saves the worker result", async () => {
      await project.run((tx) =>
        tx.seoWebsiteIntelligence.updateMany({
          where: { websiteId },
          data: { settings: { weeklyReport: true, monthlyReport: true } },
        }),
      );
      const at = new Date();
      await project.run((tx) => seoScheduler.sweep(tx, project.owner, at));
      await project.run((tx) => seoScheduler.sweep(tx, project.owner, at));
      const picks = await project.run((tx) =>
        tx.seoIntelligenceRun.findMany({
          where: { websiteId, kind: "report" },
        }),
      );
      expect(picks).toHaveLength(2);
      const cadence = (value: unknown) =>
        (value as { cadence: string }).cadence;
      expect(picks.map((run) => cadence(run.options)).sort()).toEqual([
        "monthly",
        "weekly",
      ]);
      for (const run of picks) {
        await seoJob.handler({
          scope: project.owner,
          jobId: randomUUID(),
          job: { resourceId: run.id, attempts: 1, maxAttempts: 3 },
          executionMode: "test",
        });
        expect(
          await getSeoHistory(project.viewer, websiteId, "report", run.id),
        ).toMatchObject({
          id: run.id,
          status: "succeeded",
          result: {
            cadence: cadence(run.options),
            metrics: null,
            comparisonMetrics: null,
            warnings: expect.arrayContaining([
              "SEO_CHANGE_REQUIRES_OBSERVED_DAYS_IN_BOTH_PERIODS",
            ]),
            topPages: [],
            ranking: { winners: [], losers: [] },
          },
        });
      }
    });

    it("persists an exact SEO proposal before it enqueues anything, then queues one approved run", async () => {
      const { tool } = seoIntelligenceOperations.find(
        ({ tool }) => tool.name === "seo_report_generate",
      )!;
      const ctx = {
        scope: project.owner,
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      };
      const args = { websiteId, idempotencyKey: randomUUID() };
      const ask = async () =>
        (await tool.execute(ctx, args)).output as {
          actionRequestId: string;
          requiresApproval: boolean;
        };
      const before = await project.run((tx) =>
        tx.seoIntelligenceRun.count({ where: { websiteId, kind: "report" } }),
      );
      const proposal = await ask();
      expect(proposal.requiresApproval).toBe(true);
      expect((await ask()).actionRequestId).toBe(proposal.actionRequestId);
      expect(
        await project.run((tx) =>
          tx.seoIntelligenceRun.count({ where: { websiteId, kind: "report" } }),
        ),
      ).toBe(before);
      await project.run(async (tx) => {
        const pending = await tx.entity.findFirstOrThrow({
          where: { id: proposal.actionRequestId, kind: "action_requests" },
        });
        await decideActionRequest(tx, project.owner, pending.id, {
          decision: "approve",
          version: pending.version,
          packageHash: data(pending).packageHash,
        });
      });
      expect(
        await project.run((tx) =>
          tx.seoIntelligenceRun.count({ where: { websiteId, kind: "report" } }),
        ),
      ).toBe(before + 1);
    });

    it("records a provider authorization outage as a failed analysis and report", async () => {
      fixture.denyPages = true;
      try {
        for (const action of ["recommendations", "report"] as const) {
          const run = await project.run((tx) =>
            requestSeoRun(tx, project.owner, websiteId, { action }),
          );
          expect(await work(run.id)).toEqual({
            status: "failed",
            errorCode: "SEO_GOOGLE_AUTH_REQUIRED",
          });
          const failed = await project.run((tx) =>
            tx.seoIntelligenceRun.findUniqueOrThrow({ where: { id: run.id } }),
          );
          expect(failed).toMatchObject({
            status: "failed",
            error: "SEO_GOOGLE_AUTH_REQUIRED",
          });
        }
      } finally {
        fixture.denyPages = false;
      }
    });

    it("blocks execution when the recorded actor lacks current SEO manage access", async () => {
      const run = await project.run(async (tx) => {
        const queued = await requestSeoRun(tx, project.owner, websiteId, {
          action: "recommendations",
        });
        await tx.seoIntelligenceRun.update({
          where: { id: queued.id },
          data: { actorId: project.viewer.userId },
        });
        return queued;
      });
      expect(await work(run.id)).toEqual({
        status: "failed",
        errorCode: "SEO_PERMISSION_DENIED",
      });
      const failed = await project.run((tx) =>
        tx.seoIntelligenceRun.findUniqueOrThrow({ where: { id: run.id } }),
      );
      expect(failed).toMatchObject({
        status: "failed",
        error: "SEO_PERMISSION_DENIED",
        result: {},
      });
    });

    it("resumes the frozen window plan without writing days past current retention", async () => {
      const run = await project.run((tx) =>
        requestSeoRun(tx, project.owner, websiteId, {
          action: "sync",
          historyDays: 90,
        }),
      );
      const staleEnd = shiftSeoDay(new Date().toISOString().slice(0, 10), -10);
      await project.run(async (tx) => {
        await tx.seoWebsiteIntelligence.updateMany({
          where: { websiteId },
          data: { settings: { retentionDays: 30 } },
        });
        await tx.seoIntelligenceRun.update({
          where: { id: run.id },
          data: {
            progress: {
              plannedEnd: staleEnd,
              plannedDays: 90,
              completedWindows: 0,
            },
          },
        });
      });
      const before = fixture.dates.length;
      await work(run.id);
      expect(fixture.dates.slice(before)).toMatchObject(
        syncWindows(staleEnd, 90),
      );
      expect(
        await project.run((tx) =>
          tx.seoPerformanceDaily.count({
            where: { websiteId, day: { lt: seoDailyRetentionCutoff(30) } },
          }),
        ),
      ).toBe(0);
    });

    it("forces tenant policies on all new SEO storage tables", async () => {
      const rows = await authDb.$queryRaw<
        Array<{ name: string; force: boolean; rls: boolean }>
      >`
      SELECT relname AS name, relforcerowsecurity AS force, relrowsecurity AS rls
      FROM pg_class WHERE relname IN ('SeoWebsiteIntelligence','SeoIntelligenceRun','SeoPerformanceDaily','SeoSnapshot','SeoRecommendation')
    `;
      expect(rows).toHaveLength(5);
      expect(rows.every((row) => row.force && row.rls)).toBe(true);
      expect(shiftSeoDay("2026-11-01", -1)).toBe("2026-10-31");
    });
  },
);
