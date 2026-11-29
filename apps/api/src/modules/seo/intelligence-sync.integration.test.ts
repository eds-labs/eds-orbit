import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { data, DomainError } from "../../shared.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import { seoIntelligenceOperations } from "./intelligence-tools.ts";
import { getSeoHistory } from "./intelligence-reads.ts";
import { seoJob } from "./intelligence-jobs.ts";
import {
  cancelSeoRun,
  requestSeoRun,
  seoScheduler,
  takeSeoProviderQuota,
} from "./intelligence-queue.ts";
import { purgeSeoHistory, shiftSeoDay } from "./intelligence-store.ts";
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
              return { rows: [] };
            },
            { cacheKey: "synthetic" },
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
      coverage: [],
      findings: [
        {
          code: "META_TITLE_MISSING",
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
    expect(
      aggregateSeoDays([
        { clicks: 4, impressions: 10, position: 4 },
        { clicks: 0, impressions: 40, position: 9 },
      ]),
    ).toEqual({ clicks: 4, impressions: 50, ctr: 0.08, position: 8 });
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
        ).toBe(4);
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
      const run = await request();
      await seoJob.handler({
        scope: project.owner,
        jobId: randomUUID(),
        job: { resourceId: run.id, attempts: 1, maxAttempts: 3 },
        executionMode: "test",
      });
      const saved = await readSeoReport(project.viewer, "audit", input);
      expect(saved.status).toBe("ok");
      expect(saved.data.lastAnalysisAt).not.toBeNull();
      expect(saved.data.records).toMatchObject([
        { code: "META_TITLE_MISSING", source: "crawl", severity: "warning" },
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
            topPages: [],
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
