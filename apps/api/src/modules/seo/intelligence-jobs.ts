import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { getSeoMatomoSummary } from "../../platform/analytics/summary.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import { retryableJobError } from "../../platform/jobs/retry.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { audit, DomainError, exception } from "../../shared.ts";
import { runSeoAudit } from "./audit-engine.ts";
import { seoAuditFindingId } from "./content-proposals.ts";
import { readSeoContentFacts } from "./content-service.ts";
import type { SeoQueryPageMetric } from "./recommendation-rules.ts";
import type { SeoSettings } from "./intelligence-contract.ts";
import {
  SEO_INTELLIGENCE,
  SEO_PROVIDER_QUOTA_WINDOW_SECONDS,
  takeSeoProviderQuota,
} from "./intelligence-queue.ts";
import {
  assertStoredSeoAccess,
  currentSeoActor,
  seoBindingKey,
  seoIdentity,
  seoTenant,
  shiftSeoDay,
  type SeoIdentity,
} from "./intelligence-store.ts";
import { syncSeoData } from "./intelligence-sync.ts";
import { persistSeoRecommendations } from "./recommendation-store.ts";
import {
  resolveSeoPeriods,
  seoReportInput,
  type SeoPeriod,
  type SeoReportOutput,
} from "./report-contract.ts";
import { readSeoReport } from "./report-service.ts";
import { readSeoPerformance } from "./service.ts";

const optionsSchema = z.object({
  historyDays: z.int().min(7).max(488).optional(),
  cadence: z.enum(["manual", "weekly", "monthly"]).default("manual"),
});
const safeError = (error: unknown) => {
  if (error instanceof DomainError) {
    if (error.code === "PROJECT_PAUSED") return error.code;
    if (error.code === "FORBIDDEN" || error.code === "CONNECTION_NOT_GRANTED")
      return "SEO_PERMISSION_DENIED";
  }
  const value =
    error instanceof DomainError
      ? error.code
      : error instanceof Error
        ? error.message
        : "";
  return /^SEO_[A-Z0-9_]{1,70}$/.test(value) ? value : "SEO_JOB_FAILED";
};
const compact = (report: SeoReportOutput, comparable: boolean) => ({
  period: report.period,
  comparisonPeriod: report.comparisonPeriod,
  metrics: report.metrics,
  comparisonMetrics: comparable ? report.comparisonMetrics : null,
  partialMetrics: report.partialMetrics,
  comparisonPartialMetrics: comparable ? report.comparisonPartialMetrics : null,
  freshness: report.freshness,
  completeness: report.completeness,
  warnings: report.warnings,
  status: report.status,
  error: report.error,
});
const auditFindingSchema = z.object({
  code: z.string(),
  source: z.literal("crawl"),
  severity: z.enum(["error", "warning", "info"]),
  url: z.string(),
  evidence: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null()]),
  ),
});
function boundedReportRows(report: SeoReportOutput, comparable: boolean) {
  const rows = report.rows.slice(0, 10);
  return comparable
    ? rows
    : rows.map((row) => ({
        ...row,
        comparison: null,
        change: null,
        signals: row.signals.filter(
          (signal) => signal === "high_impressions_low_ctr",
        ),
      }));
}
function requireAvailable(report: SeoReportOutput) {
  if (report.status === "unavailable")
    throw new DomainError(
      report.error?.code ?? "SEO_REPORT_UNAVAILABLE",
      report.error?.retryable ? 503 : 409,
    );
}
const metricRows = (report?: SeoReportOutput) =>
  report?.rows.flatMap(
    ({ keys: [key], signals: _signals, change: _change, ...metrics }) =>
      key && key.length < 256 ? [{ key, ...metrics }] : [],
  ) ?? [];

async function blockSeoJob(tx: DbTx, scope: Scope, id: string, error: string) {
  await tx.seoIntelligenceRun.updateMany({
    where: {
      ...seoTenant(scope),
      id,
      status: { in: ["queued", "running", "retry_scheduled"] },
    },
    data: { status: "blocked_dependency", error, finishedAt: new Date() },
  });
}
export const seoJob: JobDef = {
  queueClass: SEO_INTELLIGENCE,
  concurrency: 2,
  leaseMs: 6 * 60_000,
  // Even the shortest jittered retry must outlast the quota window.
  retryDelayMs: 2 * SEO_PROVIDER_QUOTA_WINDOW_SECONDS * 1000,
  retryJitter: 0.4,
  reportRetryExceptions: false,
  onBlockedByPause: (tx, job, scope) =>
    blockSeoJob(tx, scope, job.resourceId, "PROJECT_PAUSED"),
  onBlockedByModule: (tx, job, scope) =>
    blockSeoJob(tx, scope, job.resourceId, "SEO_DISABLED"),
  async onLeaseExpired(tx, scope, job) {
    await tx.seoIntelligenceRun.updateMany({
      where: { ...seoTenant(scope), id: job.resourceId, status: "running" },
      data:
        job.attempts >= job.maxAttempts
          ? {
              status: "failed",
              finishedAt: new Date(),
              error: "SEO_LEASE_EXPIRED",
            }
          : { status: "retry_scheduled", error: "SEO_LEASE_EXPIRED" },
    });
  },
  async handler({ scope: worker, job, jobId }) {
    const id = z.uuid().parse(job.resourceId);
    const attemptDeadline = performance.now() + 5 * 60_000;
    const txFor = <T>(fn: (tx: DbTx) => Promise<T>) =>
      scoped(worker.workspaceId, worker.projectId, fn);
    const row = await txFor(async (tx) => {
      const existing = await tx.seoIntelligenceRun.findFirst({
        where: { ...seoTenant(worker), id },
      });
      if (
        !existing ||
        !["queued", "running", "retry_scheduled"].includes(existing.status)
      )
        return null;
      const attempt = z
        .object({ attempt: z.number().optional() })
        .parse(existing.progress).attempt;
      if (
        existing.status === "running" &&
        attempt != null &&
        attempt >= job.attempts
      )
        return null;
      // The queue lease serializes claims. This fence also rejects a late commit from an expired attempt.
      await tx.seoIntelligenceRun.update({
        where: { id },
        data: {
          status: "running",
          error: null,
          progress: { ...(existing.progress as object), attempt: job.attempts },
        },
      });
      return existing;
    });
    if (!row) return;
    const identity: SeoIdentity = {
      ...seoTenant(worker),
      websiteId: row.websiteId,
      provider: row.provider,
      bindingId: row.bindingId,
    };
    const actorSeed = { ...worker, userId: row.actorId };
    let progress = {
      ...(row.progress as Record<string, string | number>),
      attempt: Number(job.attempts),
    };
    const persist = async <T>(
      fn: (tx: DbTx, settings: SeoSettings, actor: Scope) => Promise<T>,
    ) => {
      if (performance.now() >= attemptDeadline)
        throw new DomainError("SEO_ATTEMPT_TIMEOUT", 503);
      const actor = await currentSeoActor(actorSeed);
      return txFor(async (tx) => {
        const active = await tx.seoIntelligenceRun.findFirst({
          where: {
            ...identity,
            id,
            status: "running",
            progress: { path: ["attempt"], equals: job.attempts },
          },
        });
        if (!active) throw new DomainError("SEO_RUN_CANCELED", 409);
        const project = await tx.project.findUniqueOrThrow({
          where: { id: worker.projectId },
          select: { paused: true },
        });
        if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
        const target = await seoIdentity(
          tx,
          actor,
          row.websiteId,
          row.provider,
          true,
        );
        if (target.identity.bindingId !== identity.bindingId)
          throw new DomainError("SEO_PROPERTY_NOT_CURRENT", 409);
        return fn(tx, target.settings, actor);
      });
    };
    const checkpoint = async (values: Record<string, string | number>) => {
      progress = { ...progress, ...values };
      await persist(async (tx) => {
        await tx.seoIntelligenceRun.update({
          where: { id },
          data: { progress },
        });
      });
    };
    try {
      const actor = await currentSeoActor(actorSeed);
      const target = await txFor((tx) =>
        seoIdentity(tx, actor, row.websiteId, row.provider, true),
      );
      const { settings, binding, site } = target;
      const charge = async (cost = 1) => {
        await persist(async () => undefined);
        await takeSeoProviderQuota(row.provider, binding.propertyId, cost);
      };
      await charge();
      await assertStoredSeoAccess(actor, identity, true);
      const options = optionsSchema.parse(row.options);
      let result: object | undefined;
      let prepareResult:
        | ((tx: DbTx, current: SeoSettings, actor: Scope) => Promise<object>)
        | undefined;
      if (row.kind === "sync") {
        result = await syncSeoData({
          actor,
          identity,
          options,
          progress,
          settings,
          charge,
          persist,
          checkpoint,
        });
      } else if (row.kind === "audit") {
        if (!settings.crawlEnabled)
          throw new DomainError("SEO_CRAWL_APPROVAL_REQUIRED", 403);
        const config = loadConfig();
        const blockedHosts = [
          config.APP_ORIGIN,
          config.MCP_RESOURCE,
          config.MCP_JWKS_URL,
          config.WEBMAIL_ORIGIN,
        ].flatMap((url) => (url ? [new URL(url).hostname] : []));
        const { snapshots, inspectionUrls, cmsUrls, manualUrls } =
          await persist(async (tx, current) => {
            const pages = await tx.seoSnapshot.findMany({
              where: { ...identity, kind: "page" },
              orderBy: { fetchedAt: "desc" },
              take: 3,
            });
            const sitemap = await tx.seoSnapshot.findFirst({
              where: { ...identity, kind: "sitemap", key: "latest" },
            });
            const inspections = await tx.seoSnapshot.findMany({
              where: { ...identity, kind: "inspection" },
              orderBy: { fetchedAt: "desc" },
              take: 30,
              select: { key: true },
            });
            const content = await readSeoContentFacts(tx, actor, site.url, {
              cmsSiteId: current.cmsSiteId,
              limit: 30,
            });
            const manual = await tx.seoContentPage.findMany({
              where: { ...seoTenant(actor), websiteId: identity.websiteId },
              orderBy: [{ updatedAt: "desc" }, { url: "asc" }],
              take: 40,
              select: { url: true },
            });
            return {
              snapshots: sitemap ? [sitemap, ...pages] : pages,
              inspectionUrls: inspections.map((item) => item.key),
              cmsUrls: content.map((item) => item.url),
              manualUrls: manual.map((item) => item.url),
            };
          });
        const sitemapUrls: string[] = [];
        const knownUrls = [...manualUrls, ...cmsUrls, ...inspectionUrls];
        for (const snapshot of snapshots) {
          if (!Array.isArray(snapshot.value)) continue;
          for (const entry of snapshot.value as Array<{
            path?: string;
            keys?: string[];
          }>) {
            if (snapshot.kind === "sitemap" && entry.path)
              sitemapUrls.push(entry.path);
            if (snapshot.kind === "page" && entry.keys?.[0])
              knownUrls.push(entry.keys[0]);
          }
        }
        const crawl = await runSeoAudit({
          websiteUrl: site.url,
          blockedHosts,
          maxPages: settings.crawlMaxPages,
          maxDepth: settings.crawlMaxDepth,
          sitemapUrls,
          knownUrls,
          onProgress: async (value) => {
            await persist(async (_tx, current) => {
              if (
                !current.crawlEnabled ||
                current.crawlMaxDepth !== settings.crawlMaxDepth ||
                current.crawlMaxPages !== settings.crawlMaxPages
              )
                throw new DomainError("SEO_CRAWL_APPROVAL_REQUIRED", 403);
            });
            await checkpoint(value);
          },
        });
        const { inventory, ...auditResult } = crawl;
        const findings = new Map(
          auditResult.findings.map((finding) => {
            const findingId = seoAuditFindingId(identity.bindingId, finding);
            return [findingId, { id: findingId, ...finding }];
          }),
        );
        const items = [...findings.values()];
        prepareResult = async (tx) => {
          const key = {
            ...seoBindingKey(identity),
            kind: "inventory_audit",
            key: id,
          };
          const value = { auditRunId: id, ...inventory };
          const fetchedAt = new Date();
          await tx.seoSnapshot.upsert({
            where: { workspaceId_projectId_websiteId_bindingId_kind_key: key },
            create: { ...key, provider: identity.provider, value, fetchedAt },
            update: { value, fetchedAt },
          });
          return {
            ...auditResult,
            findings: items,
            counts: {
              errors: items.filter((item) => item.severity === "error").length,
              warnings: items.filter((item) => item.severity === "warning")
                .length,
              info: items.filter((item) => item.severity === "info").length,
            },
          };
        };
      } else {
        const { period } = resolveSeoPeriods(
          seoReportInput.parse({
            preset: options.cadence === "weekly" ? 7 : 28,
          }),
          row.createdAt,
        );
        const today = shiftSeoDay(period.endDate, 1);
        const monthly = options.cadence === "monthly";
        const weekly = options.cadence === "weekly";
        const daysSinceSunday = new Date(today + "T00:00:00Z").getUTCDay() || 7;
        const endDate = monthly
          ? shiftSeoDay(today.slice(0, 8) + "01", -1)
          : weekly
            ? shiftSeoDay(today, -daysSinceSunday)
            : period.endDate;
        const startDate = monthly
          ? endDate.slice(0, 8) + "01"
          : weekly
            ? shiftSeoDay(endDate, -6)
            : period.startDate;
        const request = {
          websiteId: row.websiteId,
          provider: row.provider,
          startDate,
          endDate,
          comparePrevious: true,
          limit: 20,
        };
        await charge(4);
        const pages = await readSeoReport(actor, "pages", request);
        requireAvailable(pages);
        const { comparisonPeriod } = pages;
        // Finalized date rows provide observed coverage for comparisons.
        const observed = async (period: SeoPeriod) => {
          await charge();
          const daily = await readSeoPerformance(actor, row.websiteId, {
            ...period,
            provider: row.provider,
            dimension: "date",
            searchType: "web",
            limit: 90,
          });
          const days = new Set(daily.rows.map((item) => item.keys[0]));
          for (
            let day = period.startDate;
            day <= period.endDate;
            day = shiftSeoDay(day, 1)
          ) {
            if (!days.has(day)) return false;
          }
          return true;
        };
        const comparable =
          comparisonPeriod !== null &&
          (await observed(pages.period)) &&
          (await observed(comparisonPeriod));
        if (!comparable)
          pages.warnings.push(
            "SEO_CHANGE_REQUIRES_OBSERVED_DAYS_IN_BOTH_PERIODS",
          );
        let keywords: SeoReportOutput | undefined;
        if (settings.keywordRetentionDays > 0) {
          await charge(4);
          keywords = await readSeoReport(actor, "keywords", request);
          requireAvailable(keywords);
        }
        if (row.kind === "recommendations") {
          const queryPages: SeoQueryPageMetric[] = [];
          for (const page of metricRows(pages).slice(0, 5)) {
            if (!settings.keywordRetentionDays) break;
            await charge();
            const queryRows = await readSeoPerformance(actor, row.websiteId, {
              startDate,
              endDate,
              provider: row.provider,
              dimension: "query",
              searchType: "web",
              page: page.key,
              limit: 30,
            });
            for (const metric of queryRows.rows)
              if (metric.keys[0])
                queryPages.push({
                  query: metric.keys[0],
                  page: page.key,
                  impressions: metric.impressions,
                });
          }
          prepareResult = async (tx, current, actor) => {
            const inspected = await tx.seoSnapshot.findMany({
              where: { ...identity, kind: "inspection" },
              take: 30,
              orderBy: { fetchedAt: "desc" },
            });
            const submitted = await tx.seoSnapshot.findFirst({
              where: { ...identity, kind: "sitemap", key: "latest" },
            });
            const inspectionSchema = z.object({
              verdict: z.string().optional(),
              indexingState: z.string().optional(),
              googleCanonical: z.string().optional(),
              userCanonical: z.string().optional(),
              lastCrawlTime: z.string().optional(),
            });
            const sitemapSchema = z.array(
              z.object({
                path: z.string(),
                errors: z.coerce.number().optional(),
                warnings: z.coerce.number().optional(),
                isPending: z.boolean().optional(),
              }),
            );
            const inspections = inspected.flatMap((snapshot) => {
              const parsed = inspectionSchema.safeParse(snapshot.value);
              return parsed.success
                ? [{ url: snapshot.key, ...parsed.data }]
                : [];
            });
            const content = await readSeoContentFacts(tx, actor, site.url, {
              cmsSiteId: current.cmsSiteId,
              limit: 100,
            });
            const audit = await tx.seoIntelligenceRun.findFirst({
              where: {
                ...identity,
                kind: "audit",
                status: "succeeded",
                finishedAt: { not: null },
              },
              orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
              select: { id: true, finishedAt: true, result: true },
            });
            const savedFindings = (
              audit?.result as { findings?: unknown } | undefined
            )?.findings;
            const findings = Array.isArray(savedFindings)
              ? savedFindings.slice(0, 400)
              : [];
            const observedAt = audit?.finishedAt?.toISOString();
            const auditFindings =
              audit && observedAt
                ? findings.flatMap((finding) => {
                    const parsed = auditFindingSchema.safeParse(finding);
                    return parsed.success
                      ? [{ ...parsed.data, auditRunId: audit.id, observedAt }]
                      : [];
                  })
                : [];
            return persistSeoRecommendations(tx, actor, identity, {
              content,
              websiteUrl: site.url,
              period: pages.period,
              comparisonPeriod: comparable ? comparisonPeriod : null,
              auditFindings,
              pages: metricRows(pages),
              keywords: metricRows(keywords),
              queryPages,
              inspections,
              sitemaps: (
                sitemapSchema.safeParse(submitted?.value).data ?? []
              ).map((item) => ({
                ...item,
                fetchedAt: submitted?.fetchedAt.toISOString(),
              })),
              persistKeywords: current.keywordRetentionDays > 0,
            });
          };
        } else {
          prepareResult = async (tx, current, actor) => {
            const recommendations = await tx.seoRecommendation.findMany({
              where: {
                ...identity,
                containsKeyword: false,
                source: { notIn: ["cms", "search_console_and_cms"] },
                status: { in: ["open", "accepted", "in_progress"] },
              },
              select: {
                id: true,
                priority: true,
                category: true,
                status: true,
                taskId: true,
                url: true,
                message: true,
              },
              take: 15,
              orderBy: { lastDetectedAt: "desc" },
            });
            const recentAudit = await tx.seoIntelligenceRun.findFirst({
              where: { ...identity, kind: "audit", status: "succeeded" },
              orderBy: { finishedAt: "desc" },
              select: {
                id: true,
                finishedAt: true,
                progress: true,
                result: true,
              },
            });
            const technical = recentAudit
              ? {
                  id: recentAudit.id,
                  finishedAt: recentAudit.finishedAt,
                  progress: recentAudit.progress,
                  counts:
                    (recentAudit.result as { counts?: unknown }).counts ?? null,
                  findings: (
                    (
                      recentAudit.result as {
                        findings?: Array<{ severity: string }>;
                      }
                    ).findings ?? []
                  )
                    .filter((finding) => finding.severity === "error")
                    .slice(0, 3),
                }
              : null;
            const inspectionCount = await tx.seoSnapshot.count({
              where: { ...identity, kind: "inspection" },
            });
            const matomo = current.matomo
              ? await getSeoMatomoSummary(
                  tx,
                  actor,
                  pages.period,
                  current.matomo,
                )
              : null;
            if (keywords && current.keywordRetentionDays > 0) {
              const idFields = {
                ...identity,
                key: id,
                kind: "report_keywords",
              };
              const keywordRows = boundedReportRows(keywords, comparable);
              await tx.seoSnapshot.upsert({
                where: {
                  workspaceId_projectId_websiteId_bindingId_kind_key: {
                    ...seoBindingKey(identity),
                    kind: "report_keywords",
                    key: id,
                  },
                },
                create: {
                  ...idFields,
                  fetchedAt: new Date(),
                  value: keywordRows,
                },
                update: {
                  fetchedAt: new Date(),
                  value: keywordRows,
                },
              });
            }
            const rankChanges = comparable
              ? pages.rows.filter((item) => item.change?.position != null)
              : [];
            const ranking = {
              winners: rankChanges
                .filter((item) => item.change!.position! < 0)
                .sort((a, b) => a.change!.position! - b.change!.position!)
                .slice(0, 5),
              losers: rankChanges
                .filter((item) => item.change!.position! > 0)
                .sort((a, b) => b.change!.position! - a.change!.position!)
                .slice(0, 5),
            };
            const priorities = ["critical", "high", "medium", "low"];
            recommendations.sort(
              (a, b) =>
                priorities.indexOf(a.priority) - priorities.indexOf(b.priority),
            );
            return {
              ...compact(pages, comparable),
              cadence: options.cadence,
              topPages: boundedReportRows(pages, comparable),
              ranking,
              recommendations,
              recentAudit: technical,
              inspectionCount,
              ...(matomo ? { matomo, matomoBinding: current.matomo } : {}),
            };
          };
        }
      }
      await charge();
      await assertStoredSeoAccess(actor, identity, true);
      await persist(async (tx, current, actor) => {
        if (row.kind === "audit" && !current.crawlEnabled)
          throw new DomainError("SEO_CRAWL_APPROVAL_REQUIRED", 403);
        const completed = prepareResult
          ? await prepareResult(tx, current, actor)
          : result;
        if (!completed)
          throw new DomainError("SEO_RUN_RESULT_UNAVAILABLE", 500);
        await tx.seoIntelligenceRun.update({
          where: { id },
          data: {
            status: "succeeded",
            finishedAt: new Date(),
            progress,
            result: JSON.parse(JSON.stringify(completed)),
          },
        });
        await audit(tx, actor, "seo.run_completed", row.websiteId, {
          runId: id,
          kind: row.kind,
        });
        const send = (kind: string, title: string) =>
          notifyMembers(tx, actor, {
            kind,
            title,
            userIds: [actor.userId],
            link: `/p/${actor.projectId}/seo`,
            dedupeKey: `seo:${id}:${kind}`,
          });
        if (row.kind === "audit" && current.notifyCriticalAudit) {
          const findings = (
            completed as { findings: Array<{ id: string; severity: string }> }
          ).findings;
          const recent = await tx.seoIntelligenceRun.findFirst({
            where: {
              ...identity,
              kind: "audit",
              status: "succeeded",
              id: { not: id },
            },
            orderBy: { finishedAt: "desc" },
            select: { result: true },
          });
          const previous =
            (recent?.result as { findings?: Array<{ id: string }> } | undefined)
              ?.findings ?? [];
          if (
            findings.some(
              (finding) =>
                finding.severity === "error" &&
                !previous.some((entry) => entry.id === finding.id),
            )
          )
            await send("seo_critical_audit", "New critical SEO audit findings");
        }
        if (row.kind === "recommendations" && current.notifyRankingLoss) {
          const loss = await tx.seoRecommendation.findFirst({
            where: {
              ...identity,
              status: "open",
              detectedAt: { gte: row.createdAt },
              OR: ["page_ranking_loss", "keyword_ranking_loss"].map((rule) => ({
                evidence: { path: ["rule"], equals: rule },
              })),
            },
            select: { id: true },
          });
          if (loss)
            await send("seo_ranking_loss", "Search ranking losses detected");
        }
      });
    } catch (error) {
      const code = safeError(error);
      const canceled = code === "SEO_RUN_CANCELED";
      const retryable =
        (!(error instanceof DomainError) ||
          error.status === 429 ||
          error.status >= 500) &&
        retryableJobError(code) &&
        job.attempts < job.maxAttempts;
      if (canceled) return { status: "canceled", errorCode: null };
      await txFor(async (tx) => {
        const { count } = await tx.seoIntelligenceRun.updateMany({
          where: {
            ...identity,
            id,
            status: "running",
            progress: { path: ["attempt"], equals: job.attempts },
          },
          data: {
            status: retryable ? "retry_scheduled" : "failed",
            error: code,
            ...(!retryable ? { finishedAt: new Date() } : {}),
          },
        });
        if (count && !retryable) await exception(tx, worker, code, jobId);
      });
      if (!retryable) return { status: "failed", errorCode: code };
      throw new Error(code);
    }
  },
};
