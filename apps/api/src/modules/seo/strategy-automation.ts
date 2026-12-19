import { entitlementsFor } from "../../platform/entitlements/entitlements.ts";
import { seoLicense } from "./seo-licensing.ts";
import { listAdvancedInsights } from "./advanced-insights.ts";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import type {
  JobDef,
  SchedulerContribution,
} from "../../platform/jobs/types.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import { audit, DomainError, exception, hash } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  currentSeoActor,
  DAY_MS,
  seoSite,
  seoTenant,
  shiftSeoDay,
} from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { listContentOpportunities } from "./strategy-content-opportunities.ts";
import {
  automationKind,
  type AutomationKind,
  type AutomationPut,
} from "./strategy-contract.ts";
import {
  loadStrategyDashboard,
  type StrategyWidgetItem,
} from "./strategy-dashboard.ts";
import {
  completedSearchDay,
  dayInCalendar,
  searchCalendar,
} from "./strategy-evidence.ts";
import { assessStrategyMeasure } from "./strategy-measures.ts";

const hour = 3_600_000;
const queueClass = "seo_strategy";
const defaults: Record<AutomationKind, number> = {
  daily_summary: 24,
  weekly_report: 168,
  monthly_strategy: 720,
  rank_loss: 24,
  opportunity: 168,
  competitor: 168,
  technical: 24,
  content: 168,
  measure_followup: 168,
  advanced_insights: 168,
};
type Automation = NonNullable<
  Awaited<ReturnType<DbTx["seoStrategyAutomation"]["findFirst"]>>
>;
const terms = (
  row: Pick<
    Automation,
    | "enabled"
    | "ownerUserId"
    | "notification"
    | "intervalHours"
    | "minimumImpact"
  >,
) =>
  hash([
    row.enabled,
    row.ownerUserId,
    row.notification,
    row.intervalHours,
    row.minimumImpact,
  ]);

const configurationFingerprint = (row: Automation) =>
  hash([row.configVersion, terms(row)]);

export async function listStrategyAutomations(
  tx: DbTx,
  scope: Scope,
  websiteId?: string,
) {
  const rights = await requireSeoAccess(tx, scope, SEO_READ, "professional");
  if (websiteId) await seoSite(tx, scope, websiteId);
  const items = await tx.seoStrategyAutomation.findMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      website: { archivedAt: null },
      ...(!seoLicense(rights).advanced
        ? { kind: { not: "advanced_insights" } }
        : {}),
    },
    orderBy: [{ websiteId: "asc" }, { kind: "asc" }],
    take: 200,
  });
  return { items };
}

export async function putStrategyAutomation(
  tx: DbTx,
  scope: Scope,
  input: AutomationPut,
  now = new Date(),
) {
  await requireSeoAccess(
    tx,
    scope,
    SEO_MANAGE,
    input.kind === "advanced_insights" && input.enabled
      ? "advanced"
      : "professional",
  );
  await seoSite(tx, scope, input.websiteId);
  const key = {
    ...seoTenant(scope),
    websiteId: input.websiteId,
    kind: input.kind,
  };
  const id = { workspaceId_projectId_websiteId_kind: key };
  const previous = await tx.seoStrategyAutomation.findUnique({ where: id });
  if (
    input.enabled &&
    !previous?.enabled &&
    (await tx.seoStrategyAutomation.count({
      where: {
        ...seoTenant(scope),
        enabled: true,
        website: { archivedAt: null },
      },
    })) >= 50
  )
    throw new DomainError("SEO_AUTOMATION_ACTIVE_LIMIT", 409);
  const settings = {
    enabled: input.enabled,
    ownerUserId: scope.userId,
    notification: input.notification,
    intervalHours:
      input.intervalHours ?? previous?.intervalHours ?? defaults[input.kind],
    minimumImpact: input.minimumImpact,
  };
  if (previous && terms(previous) === terms(settings))
    return { automation: previous };
  const nextRunAt = settings.enabled
    ? new Date(+now + settings.intervalHours * hour)
    : null;
  const data = {
    ...settings,
    nextRunAt,
    lastError: null,
    lastFingerprint: null,
  };
  const automation = await tx.seoStrategyAutomation.upsert({
    where: id,
    update: { ...data, configVersion: { increment: 1 } },
    create: { ...key, ...data },
  });
  if (nextRunAt)
    await tx.project.updateMany({
      where: {
        id: scope.projectId,
        workspaceId: scope.workspaceId,
        workDueAt: { gt: nextRunAt },
      },
      data: { workDueAt: nextRunAt },
    });
  await audit(tx, scope, "seo.strategy_automation_saved", automation.id, {
    websiteId: input.websiteId,
    kind: input.kind,
    enabled: settings.enabled,
    intervalHours: settings.intervalHours,
    paidBudgetMicros: 0,
  });
  return { automation };
}

export async function listStrategyReports(
  tx: DbTx,
  scope: Scope,
  websiteId?: string,
) {
  const rights = await requireSeoAccess(tx, scope, SEO_READ, "professional");
  if (websiteId) await seoSite(tx, scope, websiteId);
  const items = await tx.seoStrategyReport.findMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      ...(!seoLicense(rights).advanced
        ? { kind: { not: "advanced_insights" } }
        : {}),
      automation: { website: { archivedAt: null } },
    },
    orderBy: [{ generatedAt: "desc" }, { id: "desc" }],
    take: 50,
  });
  // Owners' GSC grants can differ from other members. Reports only persist
  // items from shared Orbit evidence or state labels, never Search Console aggregates.
  return { items };
}

export const strategyScheduler: SchedulerContribution = {
  async sweep(tx, scope, at) {
    const { advanced, professional } = seoLicense(
      await entitlementsFor(scope.workspaceId),
    );
    if (!professional) return { queued: 0 };
    const due = await tx.seoStrategyAutomation.findMany({
      where: {
        ...seoTenant(scope),
        enabled: true,
        ...(!advanced ? { kind: { not: "advanced_insights" } } : {}),
        nextRunAt: { lte: at },
        website: { archivedAt: null },
      },
      orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
      take: 8,
    });
    let queued = 0;
    for (const row of due) {
      const initialSlot = +row.nextRunAt!;
      const cadence = row.intervalHours * hour;
      const slot = new Date(
        initialSlot + Math.floor((+at - initialSlot) / cadence) * cadence,
      );
      const next = new Date(+slot + cadence);
      await tx.seoStrategyAutomation.update({
        where: { id: row.id },
        data: { nextRunAt: next },
      });
      await enqueue(
        tx,
        { ...scope, userId: row.ownerUserId },
        queueClass,
        row.id,
        "seo:strategy:" +
          row.id +
          ":" +
          row.configVersion +
          ":" +
          slot.toISOString(),
        at,
        { slot: slot.toISOString(), terms: configurationFingerprint(row) },
      );
      queued++;
    }
    return { queued };
  },
  async nextDueAt(tx, scope) {
    const { advanced, professional } = seoLicense(
      await entitlementsFor(scope.workspaceId),
    );
    if (!professional) return null;
    const next = await tx.seoStrategyAutomation.findFirst({
      where: {
        ...seoTenant(scope),
        enabled: true,
        ...(!advanced ? { kind: { not: "advanced_insights" } } : {}),
        website: { archivedAt: null },
      },
      orderBy: { nextRunAt: "asc" },
      select: { nextRunAt: true },
    });
    return next?.nextRunAt ?? null;
  },
};

const signalWidgets: Partial<Record<AutomationKind, string>> = {
  rank_loss: "ranking-changes",
  opportunity: "keyword-opportunities",
  competitor: "competitor-trends",
  technical: "technical-issues",
};
const labelByWidget: Record<string, string> = {
  goals: "Active goals",
  "content-pipeline": "Content briefs",
  "open-measures": "Open measures",
  "completed-measures": "Implemented measures",
  "ranking-changes": "Comparable rank changes",
  "competitor-trends": "Competitor changes",
  "keyword-opportunities": "Highest keyword opportunity",
};
const reportWidgets = new Set(Object.keys(labelByWidget));
const scheduledJob = z.object({
  resourceId: z.uuid(),
  actorId: z.string(),
  slot: z.iso.datetime(),
  terms: z.string(),
});

async function dueMeasureItems(scope: Scope, row: Automation, slot: Date) {
  const { websiteId } = row;
  const summary: StrategyWidgetItem[] = [];
  const availableThrough = completedSearchDay(slot);
  const rows = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
    return tx.seoStrategyMeasure.findMany({
      where: {
        ...seoTenant(scope),
        websiteId,
        status: "implemented",
        implementedAt: { lt: new Date(+slot - 9 * DAY_MS) },
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: 12,
      select: {
        id: true,
        title: true,
        implementedAt: true,
        landingUrl: true,
        keywordId: true,
      },
    });
  });
  // AP01 retains property-day metrics. A page or query needs its own exact
  // saved window, so keep it as a pending review rather than substituting site totals.
  let measured = 0;
  for (const measure of rows) {
    const day = dayInCalendar(measure.implementedAt!, searchCalendar);
    const afterEnd = shiftSeoDay(day, 7);
    if (afterEnd > availableThrough) continue;
    const href = "/p/" + scope.projectId + "/seo/measures?website=" + websiteId;
    if (measure.landingUrl || measure.keywordId || measured >= 3) {
      summary.push({ label: measure.title, value: null, href });
      continue;
    }
    const result = await assessStrategyMeasure(
      scope,
      measure.id,
      {
        metric: "organic_clicks",
        beforeStart: shiftSeoDay(day, -7),
        beforeEnd: shiftSeoDay(day, -1),
        afterStart: shiftSeoDay(day, 1),
        afterEnd,
      },
      {
        async confirm(tx) {
          const current = await tx.seoStrategyAutomation.findFirst({
            where: {
              ...seoTenant(scope),
              id: row.id,
              website: { archivedAt: null, project: { paused: false } },
            },
          });
          return Boolean(
            current &&
            configurationFingerprint(current) === configurationFingerprint(row),
          );
        },
      },
    );
    measured++;
    summary.push({
      label: measure.title,
      value: result.measure.status === "evaluated" ? 1 : null,
      href,
    });
  }
  return summary;
}

async function generateReport(scope: Scope, row: Automation, slot: Date) {
  const kind = automationKind.parse(row.kind);
  const dashboard = await loadStrategyDashboard(
    scope,
    row.websiteId,
    kind === "daily_summary" ? 7 : 28,
    { at: slot },
  );
  let items: StrategyWidgetItem[] = [];
  let quality = "ready";
  const signal = signalWidgets[kind];
  if (signal) {
    const widget = dashboard.widgets.find(({ id }) => id === signal)!;
    quality = widget.status;
    const candidates =
      kind === "rank_loss" ? dashboard.rankLosses : widget.items;
    items = candidates
      .filter(
        ({ value }) => value !== null && Math.abs(value) >= row.minimumImpact,
      )
      .slice(0, 8);
  } else if (kind === "content") {
    const suggestions = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      listContentOpportunities(
        tx,
        scope,
        row.websiteId,
        { limit: 12, offset: 0 },
        null,
        { includeCms: false },
      ),
    );
    items = suggestions.items
      .filter((item) => !item.duplicateBriefId)
      .map((item) => ({
        label: item.topic,
        value:
          item.priority === "high" ? 3 : item.priority === "medium" ? 2 : 1,
        href: "/p/" + scope.projectId + "/seo/content?website=" + row.websiteId,
      }))
      .filter(({ value }) => value >= row.minimumImpact);
  } else if (kind === "advanced_insights") {
    const evidence = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      listAdvancedInsights(tx, scope, row.websiteId),
    );
    items = evidence.items
      .filter(
        (item) => item.opportunityScore >= row.minimumImpact && !item.measureId,
      )
      .slice(0, 8)
      .map((item) => ({
        label: item.title,
        value: item.opportunityScore,
        href:
          "/p/" +
          scope.projectId +
          "/seo/recommendations?website=" +
          row.websiteId,
      }));
    quality = evidence.items.length ? "limited" : "unavailable";
  } else if (kind === "measure_followup") {
    items = await dueMeasureItems(scope, row, slot);
  } else {
    items = dashboard.widgets
      .filter(({ id }) => reportWidgets.has(id))
      .map(({ id, value }) => ({ label: labelByWidget[id]!, value }));
    const organic = dashboard.widgets.find(
      ({ id }) => id === "organic-performance",
    );
    quality = organic?.status === "ready" ? "ready" : "limited";
  }
  const analytics = dashboard.widgets.find(({ id }) => id === "conversions");
  const providerFailed =
    ["failed", "blocked_dependency", "unavailable"].includes(
      dashboard.provisioning,
    ) ||
    dashboard.analyticsError ||
    dashboard.providerProblems > 0;
  return {
    items,
    quality,
    providerFailed,
    analyticsState: analytics?.status ?? "unavailable",
  };
}

export const strategyAutomationJob: JobDef = {
  queueClass,
  concurrency: 2,
  async handler({ scope, job, jobId }) {
    const payload = scheduledJob.parse(job);
    const actor = await currentSeoActor({ ...scope, userId: payload.actorId });
    const read = async (tx: DbTx) => {
      const rights = await requireSeoAccess(
        tx,
        actor,
        SEO_MANAGE,
        "professional",
      );
      return tx.seoStrategyAutomation.findFirst({
        where: {
          ...seoTenant(actor),
          id: payload.resourceId,
          enabled: true,
          ...(!seoLicense(rights).advanced
            ? { kind: { not: "advanced_insights" } }
            : {}),
          website: { archivedAt: null, project: { paused: false } },
        },
      });
    };
    const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
      scoped(actor.workspaceId, actor.projectId, fn);
    const initial = await run(read);
    if (!initial || configurationFingerprint(initial) !== payload.terms)
      return { status: "canceled", errorCode: null };
    const slot = new Date(payload.slot);
    const key = {
      ...seoTenant(actor),
      websiteId: initial.websiteId,
      automationId: initial.id,
      slotAt: slot,
    };
    if (
      await run((tx) =>
        tx.seoStrategyReport.findUnique({
          where: { workspaceId_projectId_websiteId_automationId_slotAt: key },
          select: { id: true },
        }),
      )
    )
      return;
    const evidence = await generateReport(actor, initial, slot);
    await run(async (tx) => {
      const current = await read(tx);
      if (!current || configurationFingerprint(current) !== payload.terms)
        return;
      if (
        await tx.seoStrategyReport.findUnique({
          where: { workspaceId_projectId_websiteId_automationId_slotAt: key },
          select: { id: true },
        })
      )
        return;
      const fingerprint = hash([
        evidence.items.map(({ label, value }) => [label, value]).sort(),
        evidence.providerFailed,
      ]);
      const digest =
        current.kind.endsWith("_report") ||
        ["daily_summary", "monthly_strategy"].includes(current.kind);
      const newSignal = current.lastFingerprint !== fingerprint;
      const report = await tx.seoStrategyReport.create({
        data: {
          ...key,
          kind: current.kind,
          quality: evidence.quality,
          evidence: { ...evidence, asOf: payload.slot },
        },
      });
      const failure = evidence.providerFailed
        ? "SEO_STRATEGY_PROVIDER_UNAVAILABLE"
        : null;
      await tx.seoStrategyAutomation.update({
        where: { id: current.id },
        data: { lastFingerprint: fingerprint, lastError: failure },
      });
      if (failure && current.lastError !== failure) {
        await exception(tx, actor, failure, jobId);
        await notifyMembers(tx, actor, {
          kind: "seo_strategy_provider",
          title: "SEO data source requires attention",
          userIds: [actor.userId],
          link:
            "/p/" +
            actor.projectId +
            "/seo/automations?website=" +
            current.websiteId,
          dedupeKey: "seo:strategy:provider:" + current.id + ":" + report.id,
        });
      }
      if (
        current.notification &&
        (digest || (newSignal && evidence.items.length))
      ) {
        await notifyMembers(tx, actor, {
          kind: "seo_strategy_report",
          title: "SEO strategy report available",
          userIds: [actor.userId],
          link:
            "/p/" +
            actor.projectId +
            "/seo/automations?website=" +
            current.websiteId,
          dedupeKey: "seo:strategy:report:" + report.id,
        });
      }
    });
  },
};
