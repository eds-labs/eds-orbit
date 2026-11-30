import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { matchingSeoCmsSite } from "./content-mapping.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can, PROJECT_READ } from "../../platform/tenancy/permissions.ts";
import { canReadSeoMatomoSummary } from "../../platform/analytics/summary.ts";
import { DomainError } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSettings } from "./intelligence-contract.ts";
import { runSummary } from "./intelligence-queue.ts";
import {
  DAY_MS,
  DEFAULT_SEO_PROVIDER,
  currentSeoActor,
  latestSuccessfulSeoSync,
  readStoredSeo,
  seoIdentity,
  seoSite,
  seoTenant,
  shiftSeoDay,
} from "./intelligence-store.ts";
import { aggregateSeoDays } from "./intelligence-sync.ts";
import { describeSeoRecommendation } from "./recommendation-rules.ts";
import { SEO_READ } from "./permissions.ts";
import type { SeoPeriod, SeoReportInput } from "./report-contract.ts";

type RunRow = Awaited<
  ReturnType<DbTx["seoIntelligenceRun"]["findFirstOrThrow"]>
>;
type StoredContext = Awaited<ReturnType<typeof seoIdentity>>;
const record = (value: unknown) =>
  z.record(z.string(), z.unknown()).parse(value);
async function allowsWorkDetails(tx: DbTx, actor: Scope) {
  try {
    await assertModuleEnabled(tx, actor, "work");
    return can(moduleScope(actor, "work"), PROJECT_READ);
  } catch (error) {
    if (error instanceof DomainError) return false;
    throw error;
  }
}
const optionalAudit = z.object({
  findings: z.array(z.record(z.string(), z.unknown())).default([]),
  coverageStatus: z.enum(["complete", "partial", "unavailable"]).optional(),
});

export async function seoWebsiteStatus(scope: Scope, websiteId: string) {
  const current = await currentSeoActor(scope);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, current, SEO_READ);
    const site = await seoSite(tx, current, websiteId);
    const settings = seoSettings.parse(site.intelligence?.settings ?? {});
    const bound = site.properties.find(
      (p) => p.provider === DEFAULT_SEO_PROVIDER,
    );
    const binding = bound
      ? { propertyId: bound.propertyId, provider: bound.provider }
      : null;
    if (!bound)
      return {
        settings,
        binding,
        latestSync: null,
        latestAudit: null,
        lastSyncedAt: null,
      };
    const latestRun = (kind: string) =>
      tx.seoIntelligenceRun.findFirst({
        where: {
          workspaceId: current.workspaceId,
          projectId: current.projectId,
          websiteId,
          provider: bound.provider,
          bindingId: bound.bindingId,
          kind,
        },
        orderBy: { createdAt: "desc" },
      });
    const [latestSync, latestAudit, lastSyncedAt] = await Promise.all([
      latestRun("sync"),
      latestRun("audit"),
      latestSuccessfulSeoSync(tx, {
        ...seoTenant(current),
        websiteId,
        provider: bound.provider,
        bindingId: bound.bindingId,
      }),
    ]);
    return {
      settings,
      binding,
      latestSync: latestSync && runSummary(latestSync),
      lastSyncedAt,
      latestAudit: latestAudit && runSummary(latestAudit),
    };
  });
}

async function runDetail(
  tx: DbTx,
  actor: Scope,
  ctx: StoredContext,
  row: RunRow,
  limit: number,
  offset: number,
) {
  const result = record(row.result);
  if (row.kind === "audit") {
    const findings = optionalAudit.parse(result).findings;
    const items: typeof findings = [];
    let bytes = 0;
    for (const finding of findings.slice(offset, offset + limit)) {
      bytes += Buffer.byteLength(JSON.stringify(finding));
      if (bytes > 32 * 1024 && items.length) break;
      items.push(finding);
    }
    return {
      ...runSummary(row),
      result: { ...result, findings: items },
      totalFindings: findings.length,
      nextOffset:
        offset + items.length < findings.length ? offset + items.length : null,
    };
  }
  if (row.kind === "report") {
    const source = result.matomoBinding;
    const matches =
      JSON.stringify(source) === JSON.stringify(ctx.settings.matomo);
    if (
      !matches ||
      !(await canReadSeoMatomoSummary(
        tx,
        actor,
        ctx.settings.matomo ?? undefined,
      ))
    ) {
      delete result.matomo;
    }
    delete result.matomoBinding;
    if (
      !(await allowsWorkDetails(tx, actor)) &&
      Array.isArray(result.recommendations)
    )
      result.recommendations = result.recommendations.map((item: unknown) => ({
        ...record(item),
        taskId: null,
      }));
    if (row.status === "succeeded" && ctx.settings.keywordRetentionDays) {
      const keywords = await tx.seoSnapshot.findFirst({
        where: {
          ...ctx.identity,
          kind: "report_keywords",
          key: row.id,
          fetchedAt: {
            gte: new Date(
              Date.now() - ctx.settings.keywordRetentionDays * DAY_MS,
            ),
          },
        },
      });
      if (keywords) result.topKeywords = keywords.value;
    }
  }
  return { ...runSummary(row), result };
}

export async function listSeoHistory(
  scope: Scope,
  websiteId: string,
  kind: "audit" | "report",
  input: {
    limit: number;
    cursor?: string;
  },
) {
  return readStoredSeo(
    scope,
    websiteId,
    DEFAULT_SEO_PROVIDER,
    async (tx, ctx) => {
      const where = { ...ctx.identity, kind };
      const cursor = input.cursor
        ? await tx.seoIntelligenceRun.findFirst({
            where: { ...where, id: input.cursor },
          })
        : undefined;
      if (input.cursor && !cursor)
        throw new DomainError("SEO_CURSOR_INVALID", 400);
      const rows = await tx.seoIntelligenceRun.findMany({
        where: {
          ...where,
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
      });
      const items = rows.slice(0, input.limit).map(runSummary);
      return {
        items,
        nextCursor: rows.length > input.limit ? items.at(-1)!.id : null,
      };
    },
  );
}

export async function getSeoHistory(
  scope: Scope,
  websiteId: string,
  kind: "audit" | "report",
  id: string,
  limit = 20,
  offset = 0,
) {
  return readStoredSeo(
    scope,
    websiteId,
    DEFAULT_SEO_PROVIDER,
    async (tx, ctx) => {
      const row = await tx.seoIntelligenceRun.findFirst({
        where: { ...ctx.identity, kind, id },
      });
      if (!row) throw new DomainError("SEO_RUN_NOT_FOUND", 404);
      return runDetail(tx, scope, ctx, row, limit, offset);
    },
  );
}

export async function readSavedAnalysis(
  scope: Scope,
  websiteId: string,
  kind: "audit" | "recommendations",
  input: SeoReportInput,
) {
  return readStoredSeo(scope, websiteId, input.provider, async (tx, ctx) => {
    if (kind === "audit") {
      const run = await tx.seoIntelligenceRun.findFirst({
        where: { ...ctx.identity, kind, status: "succeeded" },
        orderBy: { finishedAt: "desc" },
      });
      const audit = run ? optionalAudit.parse(run.result) : null;
      const rows =
        audit?.findings.filter(
          (item) => !input.severity || item.severity === input.severity,
        ) ?? [];
      return {
        identity: ctx.identity,
        records: rows,
        auditCoverage: audit?.coverageStatus,
        lastAnalysisAt: run?.finishedAt?.toISOString() ?? null,
      };
    }
    const records = await recommendationRows(tx, scope, ctx, input);
    const run = await tx.seoIntelligenceRun.findFirst({
      where: { ...ctx.identity, kind, status: "succeeded" },
      orderBy: { finishedAt: "desc" },
    });
    return {
      identity: ctx.identity,
      records,
      lastAnalysisAt: run?.finishedAt?.toISOString() ?? null,
    };
  });
}

async function recommendationRows(
  tx: DbTx,
  scope: Scope,
  ctx: StoredContext,
  input: {
    recommendationStatus?: string;
    priority?: string;
    category?: string;
    id?: string;
  },
) {
  const cmsSite = await matchingSeoCmsSite(
    tx,
    scope,
    ctx.site.url,
    ctx.settings.cmsSiteId,
  );
  const rows = await tx.seoRecommendation.findMany({
    where: {
      ...ctx.identity,
      AND: [
        {
          OR: [
            { source: { notIn: ["cms", "search_console_and_cms"] } },
            ...(cmsSite
              ? [{ evidence: { path: ["siteId"], equals: cmsSite.id } }]
              : []),
          ],
        },
      ],
      OR: [
        { containsKeyword: false },
        ...(ctx.settings.keywordRetentionDays
          ? [
              {
                containsKeyword: true,
                lastDetectedAt: {
                  gte: new Date(
                    Date.now() - ctx.settings.keywordRetentionDays * DAY_MS,
                  ),
                },
              },
            ]
          : []),
      ],
      ...(input.recommendationStatus
        ? { status: input.recommendationStatus }
        : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.id ? { id: input.id } : {}),
    },
    select: {
      id: true,
      category: true,
      priority: true,
      status: true,
      url: true,
      evidence: true,
      source: true,
      ruleVersion: true,
      confidence: true,
      message: true,
      startDate: true,
      endDate: true,
      detectedAt: true,
      lastDetectedAt: true,
      taskId: true,
    },
    orderBy: [{ lastDetectedAt: "desc" }, { id: "asc" }],
    take: 500,
  });
  const showTasks = await allowsWorkDetails(tx, scope);
  return rows.map((row) => ({
    ...row,
    ...describeSeoRecommendation(row),
    taskId: showTasks ? row.taskId : null,
  }));
}

export async function getSeoRecommendation(
  scope: Scope,
  websiteId: string,
  id: string,
) {
  return readStoredSeo(
    scope,
    websiteId,
    DEFAULT_SEO_PROVIDER,
    async (tx, ctx) => {
      const [row] = await recommendationRows(tx, scope, ctx, { id });
      if (!row) throw new DomainError("SEO_RECOMMENDATION_NOT_FOUND", 404);
      return row;
    },
  );
}

export async function persistedSeoPerformance(
  scope: Scope,
  websiteId: string,
  provider: string,
  period: SeoPeriod,
  comparison: SeoPeriod | null,
) {
  return readStoredSeo(scope, websiteId, provider, async (tx, ctx) => {
    const load = async (period: SeoPeriod) => {
      const days = await tx.seoPerformanceDaily.findMany({
        where: {
          ...ctx.identity,
          day: { gte: period.startDate, lte: period.endDate },
        },
        orderBy: { day: "asc" },
      });
      const observed = new Set(days.map((row) => row.day));
      const missingDays: string[] = [];
      for (
        let day = period.startDate;
        day <= period.endDate;
        day = shiftSeoDay(day, 1)
      )
        if (!observed.has(day)) missingDays.push(day);
      const summary = aggregateSeoDays(days);
      return {
        rows: days.map(({ day, clicks, impressions, position }) => ({
          keys: [day],
          clicks,
          impressions,
          position,
          ctr: impressions ? clicks / impressions : 0,
          comparison: null,
          change: null,
          signals: [],
        })),
        metrics: missingDays.length ? null : summary,
        partialMetrics: missingDays.length ? summary : null,
        observedDayCoverage: !days.length
          ? ("empty" as const)
          : missingDays.length
            ? ("partial" as const)
            : ("complete" as const),
        missingDays,
        dataThrough: missingDays.length
          ? missingDays[0] === period.startDate
            ? null
            : shiftSeoDay(missingDays[0]!, -1)
          : (days.at(-1)?.day ?? null),
        coveredPeriod: days.length
          ? { startDate: days[0]!.day, endDate: days.at(-1)!.day }
          : null,
        fetchedAt: days.length
          ? new Date(
              Math.max(...days.map((row) => +row.fetchedAt)),
            ).toISOString()
          : null,
      };
    };
    return {
      identity: ctx.identity,
      current: await load(period),
      previous: comparison ? await load(comparison) : null,
      lastSyncedAt: await latestSuccessfulSeoSync(tx, ctx.identity),
    };
  });
}
