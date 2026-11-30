import { createHash, randomUUID } from "node:crypto";
import Redis from "ioredis";
import { type DbTx, scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import type { SchedulerContribution } from "../../platform/jobs/types.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireSeoProvider } from "./providers.ts";
import { prepareGoogleInspection } from "./provider/google-http.ts";
import { seoSwitchedOn } from "./gate.ts";
import { resolveSeoPeriods, seoReportInput } from "./report-contract.ts";
import { seoRunInput, seoSettings } from "./intelligence-contract.ts";
import {
  DAY_MS,
  DEFAULT_SEO_PROVIDER,
  purgeSeoHistory,
  seoBindingKey,
  seoIdentity,
  seoTenant,
  shiftSeoDay,
} from "./intelligence-store.ts";

export const SEO_INTELLIGENCE = "seo_intelligence";
export const SEO_PROVIDER_QUOTA_WINDOW_SECONDS = 60;
const active = ["queued", "running", "retry_scheduled"];
type RunInput = ReturnType<typeof seoRunInput.parse>;
type ReportCadence = "manual" | "weekly" | "monthly";

export async function requestSeoRun(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: RunInput,
  scheduled?: { slot: string; cadence?: ReportCadence },
) {
  const { identity, settings, binding, site } = await seoIdentity(
    tx,
    scope,
    websiteId,
    DEFAULT_SEO_PROVIDER,
    true,
  );
  if (input.action === "audit" && !settings.crawlEnabled)
    throw new DomainError("SEO_CRAWL_APPROVAL_REQUIRED", 403);
  if (input.action === "audit")
    prepareGoogleInspection({ externalId: binding.propertyId, url: site.url });
  await requireSeoProvider(identity.provider).preparePropertyListing(
    tx,
    scope,
    binding.connectionId,
  );
  if (input.historyDays !== undefined && input.action !== "sync")
    throw new DomainError("SEO_SYNC_RANGE_INVALID", 400);
  if (input.historyDays && input.historyDays > settings.retentionDays)
    throw new DomainError("SEO_SYNC_RANGE_EXCEEDS_RETENTION", 400);
  const key =
    input.action +
    ":" +
    (scheduled?.slot ?? input.idempotencyKey ?? randomUUID());
  const existing = await tx.seoIntelligenceRun.findFirst({
    where: { ...identity, key },
  });
  if (existing) return runSummary(existing);
  const cadence = scheduled?.cadence ?? "manual";
  const inProgress = await tx.seoIntelligenceRun.findFirst({
    where: {
      ...identity,
      kind: input.action,
      status: { in: active },
      ...(input.action === "report"
        ? { options: { path: ["cadence"], equals: cadence } }
        : {}),
    },
  });
  if (inProgress) return runSummary(inProgress);
  const runningProject = await tx.seoIntelligenceRun.count({
    where: { ...seoTenant(scope), status: { in: active } },
  });
  if (runningProject >= 8) throw new DomainError("SEO_PROJECT_JOB_LIMIT", 429);

  const bindingRecord = {
    ...seoBindingKey(identity),
    kind: "binding",
    key: identity.provider,
  };
  await tx.seoSnapshot.upsert({
    where: {
      workspaceId_projectId_websiteId_bindingId_kind_key: bindingRecord,
    },
    create: {
      ...bindingRecord,
      provider: identity.provider,
      fetchedAt: new Date(),
      value: {
        propertyId: binding.propertyId,
        connectionId: binding.connectionId,
      },
    },
    update: { fetchedAt: new Date() },
  });
  const row = await tx.seoIntelligenceRun.create({
    data: {
      ...identity,
      key,
      kind: input.action,
      actorId: scope.userId,
      status: "queued",
      options: {
        ...(input.historyDays ? { historyDays: input.historyDays } : {}),
        cadence,
      },
    },
  });
  await enqueue(tx, scope, SEO_INTELLIGENCE, row.id, "seo:" + row.id);
  await audit(tx, scope, "seo.run_requested", websiteId, {
    runId: row.id,
    kind: row.kind,
  });
  return runSummary(row);
}

type RunRow = Awaited<
  ReturnType<DbTx["seoIntelligenceRun"]["findFirstOrThrow"]>
>;
export function runSummary(row: RunRow) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    error: row.error,
    progress: row.progress,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    finishedAt: row.finishedAt,
    options: row.options,
  };
}

export async function cancelSeoRun(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const { identity } = await seoIdentity(
    tx,
    scope,
    websiteId,
    DEFAULT_SEO_PROVIDER,
    true,
  );
  const row = await tx.seoIntelligenceRun.findFirst({
    where: { ...identity, id },
  });
  if (!row) throw new DomainError("SEO_RUN_NOT_FOUND", 404);
  if (!active.includes(row.status)) return runSummary(row);
  const next = await tx.seoIntelligenceRun.update({
    where: { id },
    data: { status: "canceled", finishedAt: new Date(), error: null },
  });
  await audit(tx, scope, "seo.run_canceled", websiteId, { runId: row.id });
  return runSummary(next);
}

const expectedFailures = new Set([
  "SEO_DISABLED",
  "SEO_ENTITLEMENT_REQUIRED",
  "FORBIDDEN",
  "SEO_ACTOR_NOT_FOUND",
  "SEO_PROPERTY_NOT_LINKED",
  "SEO_WEBSITE_NOT_FOUND",
  "SEO_PROJECT_JOB_LIMIT",
  "SEO_CONNECTION_NOT_FOUND",
  "SEO_CONNECTION_RECONNECT_REQUIRED",
  "SEO_APP_NOT_CONFIGURED",
  "SEO_GOOGLE_APP_NOT_GRANTED",
  "SEO_GOOGLE_APP_INVALID",
  "SEO_GOOGLE_SCOPE_MISSING",
]);

export const seoScheduler: SchedulerContribution = {
  async sweep(tx, worker, at) {
    if (!seoSwitchedOn()) return { queued: 0 };
    const sites = await tx.seoWebsiteIntelligence.findMany({
      where: {
        ...seoTenant(worker),
        website: {
          archivedAt: null,
          properties: { some: { provider: DEFAULT_SEO_PROVIDER } },
        },
      },
      orderBy: { websiteId: "asc" },
    });
    const yesterday = resolveSeoPeriods(seoReportInput.parse({ preset: 7 }), at)
      .period.endDate;
    const day = shiftSeoDay(yesterday, 1);
    const dayNumber = Math.floor(Date.parse(day) / DAY_MS);
    let queued = 0;
    for (const site of sites) {
      const actor = await actorScope(
        worker.workspaceId,
        worker.projectId,
        site.updatedBy,
      );
      if (!actor) continue;
      const settings = seoSettings.parse(site.settings);
      const plans: Array<{
        action: RunInput["action"];
        slot: string;
        cadence?: ReportCadence;
      }> = [];
      if (settings.dailySync) plans.push({ action: "sync", slot: day });
      if (settings.recommendationIntervalDays)
        plans.push({
          action: "recommendations",
          slot: String(
            Math.floor(dayNumber / settings.recommendationIntervalDays),
          ),
        });
      if (settings.weeklyReport)
        plans.push({
          action: "report",
          slot: "week:" + Math.floor((dayNumber + 3) / 7),
          cadence: "weekly",
        });
      if (settings.monthlyReport)
        plans.push({
          action: "report",
          slot: "month:" + day.slice(0, 7),
          cadence: "monthly",
        });
      for (const { action, slot, cadence } of plans) {
        try {
          const run = await requestSeoRun(
            tx,
            actor,
            site.websiteId,
            { action },
            { slot, cadence },
          );
          if (run.status === "queued" && +run.createdAt >= +at) queued++;
        } catch (error) {
          if (
            !(error instanceof DomainError) ||
            !expectedFailures.has(error.code)
          )
            throw error;
        }
      }
    }
    return { queued };
  },
  async nextDueAt(_tx, _scope, at) {
    return new Date((Math.floor(+at / DAY_MS) + 1) * DAY_MS);
  },
};

export const seoRetentionTask = {
  name: "seo-retention",
  retentionWhileDisabled: true,
  async run(scope: Scope) {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const websites = await tx.seoWebsite.findMany({
        where: seoTenant(scope),
        select: { id: true },
      });
      for (const site of websites) {
        const where = {
          ...seoTenant(scope),
          websiteId: site.id,
          kind: "retention",
        };
        // Use a marker with no user data so retention executes only once per day.
        const marker = await tx.seoSnapshot.findFirst({
          where: { ...where, key: day },
        });
        if (marker) continue;
        await purgeSeoHistory(tx, scope, site.id, now);
        await tx.seoSnapshot.deleteMany({ where });
        await tx.seoSnapshot.create({
          data: {
            ...where,
            key: day,
            provider: "internal",
            bindingId: site.id,
            value: {},
            fetchedAt: now,
          },
        });
      }
    });
    return { wakeAt: new Date((Math.floor(+now / DAY_MS) + 1) * DAY_MS) };
  },
};

const quota = `
for i=1,#KEYS do
  if tonumber(redis.call('GET',KEYS[i]) or '0') + tonumber(ARGV[3]) > tonumber(ARGV[i]) then return 0 end
end
for i=1,#KEYS do
  if redis.call('INCRBY',KEYS[i],ARGV[3]) == tonumber(ARGV[3]) then redis.call('EXPIRE',KEYS[i],${SEO_PROVIDER_QUOTA_WINDOW_SECONDS}) end
end
return 1`;
type SeoQuotaClient = Redis & {
  takeSeoQuota(
    provider: string,
    property: string,
    providerLimit: number,
    propertyLimit: number,
    cost: number,
  ): Promise<number>;
};
let redis: SeoQuotaClient | undefined;
export async function takeSeoProviderQuota(
  provider: string,
  propertyId: string,
  cost = 1,
) {
  if (!redis) {
    const client = new Redis(process.env.REDIS_URL!, {
      lazyConnect: true,
      connectTimeout: 1500,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
    }) as SeoQuotaClient;
    client.defineCommand("takeSeoQuota", { numberOfKeys: 2, lua: quota });
    client.on("error", () => undefined);
    client.on("end", () => {
      if (redis === client) redis = undefined;
    });
    redis = client;
  }
  const prefix =
    "orbit:" + (process.env.QUEUE_NAMESPACE ?? "local") + ":seo:" + provider;
  const property = createHash("sha256").update(propertyId).digest("hex");
  const result = await redis
    .takeSeoQuota(prefix + ":provider", prefix + ":" + property, 240, 45, cost)
    .catch(() => {
      throw new DomainError("SEO_QUOTA_UNAVAILABLE", 503);
    });
  if (result !== 1) throw new DomainError("SEO_PROVIDER_RATE_LIMITED", 429);
}
