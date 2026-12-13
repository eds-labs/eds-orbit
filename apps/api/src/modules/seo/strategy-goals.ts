import {
  advancedSeoMetrics,
  isAdvancedSeoMetric,
} from "./advanced-contract.ts";
import { activeAdvancedPrompt } from "./advanced-evidence.ts";
import { seoLicense } from "./seo-licensing.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { projectMembership } from "../../platform/tenancy/member-scope.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { DAY_MS, seoSite, seoTenant } from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import {
  strategyMetric,
  strategyMetricTier,
  rankStrategyMetrics,
  type GoalCreate,
  type GoalPatch,
} from "./strategy-contract.ts";
import {
  lastCompleteDay,
  metricCalendar,
  isConversionMetric,
  readStrategyMetric,
  unavailableReading,
  type StrategyReading,
} from "./strategy-evidence.ts";

export async function assertStrategyResponsible(scope: Scope, userId: string) {
  const member = await projectMembership(scope.projectId, userId);
  if (!member?.role || member.workspaceId !== scope.workspaceId)
    throw new DomainError("SEO_RESPONSIBLE_NOT_IN_PROJECT", 422);
}

export async function validateStrategyMapping(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  metric: string,
) {
  const mapping = await tx.seoConversionGoalMapping.findFirst({
    where: { ...seoTenant(scope), websiteId, id, archivedAt: null },
    select: { category: true },
  });
  if (!mapping || (metric !== "conversion_rate" && metric !== mapping.category))
    throw new DomainError("SEO_CONVERSION_MAPPING_NOT_FOUND", 404);
}

function validateGoalNumbers(
  input: Pick<
    GoalCreate,
    "metric" | "baseline" | "target" | "startDate" | "endDate"
  >,
) {
  const { metric, startDate, endDate, baseline, target } = input;
  const days = (Date.parse(endDate) - Date.parse(startDate)) / DAY_MS + 1;
  if (days < 1 || days > (isConversionMetric(metric) ? 90 : 366))
    throw new DomainError("SEO_GOAL_PERIOD_INVALID", 422);
  if (metric === "rank" && (baseline < 1 || target < 1 || target > baseline))
    throw new DomainError("SEO_GOAL_TARGET_INVALID", 422);
  if (metric !== "rank" && target < baseline)
    throw new DomainError("SEO_GOAL_TARGET_INVALID", 422);
  if (
    (metric === "visibility" && Math.max(baseline, target) > 100) ||
    (["conversion_rate", "ai_citation_share"].includes(metric) &&
      Math.max(baseline, target) > 100)
  )
    throw new DomainError("SEO_GOAL_TARGET_INVALID", 422);
}

export async function validateGoalCreate(
  tx: DbTx,
  scope: Scope,
  input: GoalCreate,
) {
  await requireSeoAccess(
    tx,
    scope,
    SEO_MANAGE,
    strategyMetricTier(input.metric),
  );
  validateGoalNumbers(input);
  if (
    (isAdvancedSeoMetric(input.metric) &&
      (input.scopeKind !== "website" || !input.websiteId)) ||
    Boolean(input.geoPromptId) !== (input.metric === "ai_citation_share")
  )
    throw new DomainError("SEO_GOAL_METRIC_SCOPE_UNSUPPORTED", 422);
  if (input.geoPromptId && input.websiteId)
    await activeAdvancedPrompt(tx, scope, input.websiteId, input.geoPromptId);
  const {
    websiteId,
    keywordId,
    clusterId,
    marketKey,
    landingUrl,
    conversionMappingId,
  } = input;
  const actualScope = keywordId
    ? "keyword"
    : clusterId
      ? "cluster"
      : marketKey
        ? "market"
        : landingUrl
          ? "landing_page"
          : websiteId
            ? "website"
            : "project";
  if (
    actualScope !== input.scopeKind ||
    [keywordId, clusterId, marketKey, landingUrl].filter(Boolean).length > 1 ||
    (actualScope !== "project" && !websiteId)
  )
    throw new DomainError("SEO_GOAL_SCOPE_INVALID", 422);
  const conversion = isConversionMetric(input.metric);
  if (
    (conversionMappingId && !conversion) ||
    (conversion &&
      (!websiteId ||
        keywordId ||
        clusterId ||
        marketKey ||
        landingUrl ||
        (!conversionMappingId && input.metric !== "conversion_rate"))) ||
    (marketKey &&
      ["organic_clicks", "organic_impressions"].includes(input.metric))
  )
    throw new DomainError("SEO_GOAL_METRIC_SCOPE_UNSUPPORTED", 422);
  const ownerUserId = input.ownerUserId ?? scope.userId;
  await assertStrategyResponsible(scope, ownerUserId);
  if (!websiteId) return { ...input, ownerUserId };
  const website = await seoSite(tx, scope, websiteId);
  const tenant = { ...seoTenant(scope), websiteId };
  if (
    keywordId &&
    !(await tx.seoKeyword.findFirst({
      where: { ...tenant, id: keywordId },
      select: { id: true },
    }))
  )
    throw new DomainError("SEO_KEYWORD_NOT_FOUND", 404);
  if (
    clusterId &&
    !(await tx.seoKeywordCluster.findFirst({
      where: { ...tenant, id: clusterId },
      select: { id: true },
    }))
  )
    throw new DomainError("SEO_KEYWORD_CLUSTER_NOT_FOUND", 404);
  const normalized = landingUrl
    ? seoPageUrl(landingUrl, website.url)
    : undefined;
  if (landingUrl && !normalized)
    throw new DomainError("SEO_CONTENT_URL_OUTSIDE_WEBSITE", 422);
  if (conversionMappingId)
    await validateStrategyMapping(
      tx,
      scope,
      websiteId,
      conversionMappingId,
      input.metric,
    );
  return { ...input, landingUrl: normalized, ownerUserId };
}

export async function createStrategyGoal(
  tx: DbTx,
  scope: Scope,
  input: GoalCreate,
) {
  const data = await validateGoalCreate(tx, scope, input);
  const count = await tx.seoStrategyGoal.count({
    where: { ...seoTenant(scope), status: "active" },
  });
  if (count >= 40) throw new DomainError("SEO_GOAL_ACTIVE_LIMIT", 409);
  const existing = await tx.seoStrategyGoal.findFirst({
    where: {
      ...seoTenant(scope),
      title: data.title,
      metric: data.metric,
      status: "active",
      startDate: data.startDate,
      endDate: data.endDate,
      websiteId: data.websiteId ?? null,
      clusterId: data.clusterId ?? null,
      keywordId: data.keywordId ?? null,
      marketKey: data.marketKey ?? null,
      landingUrl: data.landingUrl ?? null,
      conversionMappingId: data.conversionMappingId ?? null,
      geoPromptId: data.geoPromptId ?? null,
    },
  });
  if (existing) throw new DomainError("SEO_GOAL_ALREADY_EXISTS", 409);
  const row = await tx.seoStrategyGoal.create({
    data: { ...data, ...seoTenant(scope), createdBy: scope.userId },
  });
  await audit(tx, scope, "seo.strategy_goal_created", row.id, {
    websiteId: row.websiteId,
    metric: row.metric,
  });
  return { goal: strategyGoalView(row) };
}

type Goal = NonNullable<
  Awaited<ReturnType<DbTx["seoStrategyGoal"]["findFirst"]>>
>;
export function strategyGoalView(goal: Goal, evidence = unavailableReading()) {
  const difference = goal.target - goal.baseline;
  const progress =
    evidence.quality !== "ready" || evidence.value === null
      ? null
      : difference
        ? (100 * (evidence.value - goal.baseline)) / difference
        : (
              goal.metric === "rank"
                ? evidence.value <= goal.target
                : evidence.value >= goal.target
            )
          ? 100
          : 0;
  return {
    ...goal,
    currentValue: evidence.value,
    quality: evidence.quality,
    progress,
    evidence,
  };
}
async function strategyGoal(tx: DbTx, scope: Scope, id: string) {
  const goal = await tx.seoStrategyGoal.findFirst({
    where: {
      ...seoTenant(scope),
      id,
      OR: [{ websiteId: null }, { website: { archivedAt: null } }],
    },
  });
  if (!goal) throw new DomainError("SEO_GOAL_NOT_FOUND", 404);
  return goal;
}

export async function patchStrategyGoal(
  tx: DbTx,
  scope: Scope,
  id: string,
  patch: GoalPatch,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const current = await strategyGoal(tx, scope, id);
  await requireSeoAccess(
    tx,
    scope,
    SEO_MANAGE,
    strategyMetricTier(current.metric),
  );
  validateGoalNumbers({
    ...current,
    metric: strategyMetric.parse(current.metric),
    ...patch,
  });
  if (patch.ownerUserId)
    await assertStrategyResponsible(scope, patch.ownerUserId);
  if (
    current.status === "archived" &&
    patch.status === "active" &&
    (await tx.seoStrategyGoal.count({
      where: { ...seoTenant(scope), status: "active" },
    })) >= 40
  )
    throw new DomainError("SEO_GOAL_ACTIVE_LIMIT", 409);
  const goal = await tx.seoStrategyGoal.update({ where: { id }, data: patch });
  await audit(tx, scope, "seo.strategy_goal_updated", id, {
    fields: Object.keys(patch),
  });
  return { goal: strategyGoalView(goal) };
}

export async function listStrategyGoals(
  tx: DbTx,
  scope: Scope,
  websiteId?: string,
) {
  const { advanced, professional } = seoLicense(
    await requireSeoAccess(tx, scope, SEO_READ),
  );
  const restrictedMetrics = [
    ...(advanced ? [] : advancedSeoMetrics),
    ...(professional ? [] : rankStrategyMetrics),
  ];
  if (websiteId) await seoSite(tx, scope, websiteId);
  const rows = await tx.seoStrategyGoal.findMany({
    where: {
      ...seoTenant(scope),
      metric: { notIn: restrictedMetrics },
      OR: [{ websiteId: null }, { websiteId, website: { archivedAt: null } }],
    },
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
    take: 100,
  });
  return { items: rows.map((row) => strategyGoalView(row)) };
}

async function measureGoal(scope: Scope, goal: Goal): Promise<StrategyReading> {
  const timezone = await scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      await requireSeoAccess(tx, scope, SEO_READ);
      return metricCalendar(tx, scope, goal.websiteId, goal.metric);
    },
  );
  if (!timezone) return unavailableReading("Organic analytics");
  const through = lastCompleteDay(timezone);
  const endDate = through < goal.endDate ? through : goal.endDate;
  return readStrategyMetric(
    scope,
    { ...goal, metric: strategyMetric.parse(goal.metric) },
    { startDate: goal.startDate, endDate },
  );
}

export async function readStrategyGoal(scope: Scope, id: string) {
  const goal = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, scope, SEO_READ);
    const latest = await strategyGoal(tx, scope, id);
    await requireSeoAccess(
      tx,
      scope,
      SEO_READ,
      strategyMetricTier(latest.metric),
    );
    return latest;
  });
  const evidence = await measureGoal(scope, goal);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const latest = await strategyGoal(tx, scope, id);
    await requireSeoAccess(
      tx,
      scope,
      SEO_READ,
      strategyMetricTier(latest.metric),
    );
    if (hash(latest) !== hash(goal))
      throw new DomainError("SEO_GOAL_CHANGED", 409);
    return { goal: strategyGoalView(latest, evidence) };
  });
}
