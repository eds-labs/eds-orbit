import { createHash } from "node:crypto";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import type { JobDef, PeriodicTask } from "../../platform/jobs/types.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  currentSeoActor,
  readStoredSeo,
  seoSite,
  seoTenant,
} from "./intelligence-store.ts";
import { reserveKeywordBudget, settleKeywordBudget } from "./keyword-budget.ts";
import {
  keywordEntry,
  keywordResearchInput,
  type KeywordAdoptInput,
  type KeywordResearchInput,
} from "./keyword-contract.ts";
import { keywordConnection } from "./keyword-provider-settings.ts";
import {
  keywordKey,
  keywordObservationDays,
  recordKeywordObservation,
  storedOpportunity,
} from "./keyword-store.ts";
import { SEO_MANAGE } from "./permissions.ts";
import { savedQueryEvidence } from "./keyword-visibility.ts";
import {
  DATAFORSEO,
  DATAFORSEO_PRICING_VERSION,
  GOOGLE_SEARCH_CONSOLE,
  SeoKeywordProviderError,
  seoKeywordProvider,
  type SeoKeywordInput,
  type SeoKeywordObservation,
  type SeoKeywordResult,
} from "./provider/index.ts";

const queue = "seo_keyword_research";
const day = 86_400_000;
const resultRetentionDays = 30;
const ledgerRetentionDays = 400;
const cacheTtlMs = day;
const ageLimitMs = 30 * 60_000;
const provider = () => seoKeywordProvider(DATAFORSEO)!;
type ResearchRow = NonNullable<
  Awaited<ReturnType<DbTx["seoKeywordResearch"]["findFirst"]>>
>;
const whereWebsite = (scope: Scope, websiteId: string) => ({
  ...seoTenant(scope),
  websiteId,
});

function paidInput(input: KeywordResearchInput): SeoKeywordInput {
  if (input.source.type === "searchConsole")
    throw new DomainError("SEO_KEYWORD_LOCAL_SOURCE", 400);
  const source =
    input.source.type === "keywords"
      ? {
          type: "keywords" as const,
          keywords: [...new Set(input.source.keywords.map(keywordKey))].sort(),
        }
      : input.source;
  return {
    country: input.country,
    language: input.language,
    limit: input.limit,
    source,
  };
}

function quote(input: KeywordResearchInput) {
  try {
    return provider().estimateCostMicros(input.capability, paidInput(input));
  } catch (error) {
    if (error instanceof SeoKeywordProviderError)
      throw new DomainError(error.code, 400);
    throw error;
  }
}

async function paidContext(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: KeywordResearchInput,
) {
  const site = await seoSite(tx, scope, websiteId);
  const estimate = quote(input);
  const connection = await keywordConnection(tx, scope);
  const drift = await tx.seoKeywordResearch.findFirst({
    where: {
      ...seoTenant(scope),
      provider: DATAFORSEO,
      connectionId: connection.id,
      pricingVersion: DATAFORSEO_PRICING_VERSION,
      errorCode: "SEO_KEYWORD_PRICE_DRIFT",
    },
    select: { id: true },
  });
  if (drift) throw new DomainError("SEO_KEYWORD_PRICE_DRIFT", 409);
  const normalized = paidInput(input);
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        site.url,
        DATAFORSEO_PRICING_VERSION,
        input.capability,
        normalized,
        connection.id,
        connection.version,
      ]),
    )
    .digest("hex");
  return { estimate, connection, normalized, hash };
}

export async function estimateKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: KeywordResearchInput,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  if (input.source.type === "searchConsole") {
    await seoSite(tx, scope, websiteId);
    return {
      provider: GOOGLE_SEARCH_CONSOLE,
      estimatedCostMicros: 0,
      capability: input.capability,
      pricingVersion: "local",
      quoteBinding: null,
    };
  }
  const { estimate, hash } = await paidContext(tx, scope, websiteId, input);
  return {
    provider: DATAFORSEO,
    estimatedCostMicros: estimate,
    capability: input.capability,
    pricingVersion: DATAFORSEO_PRICING_VERSION,
    quoteBinding: hash,
  };
}

export async function requestKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: KeywordResearchInput,
  approvedEstimateMicros?: number,
  quoteBinding?: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const key = whereWebsite(scope, websiteId);
  const { estimate, connection, normalized, hash } = await paidContext(
    tx,
    scope,
    websiteId,
    input,
  );
  if (
    approvedEstimateMicros === undefined ||
    approvedEstimateMicros !== estimate ||
    (quoteBinding !== undefined && quoteBinding !== hash)
  )
    throw new DomainError("SEO_KEYWORD_ESTIMATE_CHANGED", 409);
  if (input.idempotencyKey) {
    const old = await tx.seoKeywordResearch.findFirst({
      where: {
        ...key,
        OR: [
          { idempotencyKey: input.idempotencyKey },
          { reusedRequestKeys: { has: input.idempotencyKey } },
        ],
      },
    });
    if (old) {
      if (old.requestHash !== hash)
        throw new DomainError("SEO_KEYWORD_IDEMPOTENCY_CONFLICT", 409);
      return { id: old.id, status: old.status };
    }
  }
  const hit = await tx.seoKeywordResearch.findFirst({
    where: {
      ...key,
      requestHash: hash,
      OR: [
        { status: { in: ["queued", "running"] } },
        {
          status: "uncertain",
          finishedAt: { gte: new Date(Date.now() - cacheTtlMs) },
        },
        {
          status: "succeeded",
          observedAt: { gte: new Date(Date.now() - cacheTtlMs) },
        },
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  if (hit) {
    if (input.idempotencyKey) {
      if (hit.reusedRequestKeys.length >= 1000)
        throw new DomainError("SEO_KEYWORD_RESEARCH_DEDUPE_LIMIT", 429);
      await tx.seoKeywordResearch.update({
        where: { id: hit.id },
        data: { reusedRequestKeys: { push: input.idempotencyKey } },
      });
    }
    return { id: hit.id, status: hit.status };
  }
  const pending = await tx.seoKeywordResearch.count({
    where: { ...seoTenant(scope), status: { in: ["queued", "running"] } },
  });
  if (pending >= 8)
    throw new DomainError("SEO_KEYWORD_RESEARCH_QUEUE_LIMIT", 429);
  const row = await tx.seoKeywordResearch.create({
    data: {
      ...key,
      status: "queued",
      actorId: scope.userId,
      provider: DATAFORSEO,
      capability: input.capability,
      pricingVersion: DATAFORSEO_PRICING_VERSION,
      connectionId: connection.id,
      credentialVersion: connection.version,
      requestHash: hash,
      idempotencyKey: input.idempotencyKey,
      input: normalized,
      estimatedCostMicros: estimate,
    },
  });
  await enqueue(tx, scope, queue, row.id, "seo-keyword:" + row.id);
  await audit(tx, scope, "seo.keyword_research_requested", websiteId, {
    researchId: row.id,
    provider: row.provider,
    capability: row.capability,
    estimate,
  });
  return { id: row.id, status: row.status };
}

export async function localKeywordResearch(
  scope: Scope,
  websiteId: string,
  input: KeywordResearchInput,
) {
  if (input.capability !== "keywordResearch")
    throw new DomainError("SEO_KEYWORD_LOCAL_SOURCE", 400);
  return readStoredSeo(
    scope,
    websiteId,
    GOOGLE_SEARCH_CONSOLE,
    async (tx, context) => {
      await requireSeoAccess(tx, scope, SEO_MANAGE);
      const evidence = await savedQueryEvidence(tx, context);
      const items = (evidence?.rows.slice(0, input.limit) ?? []).map((row) => ({
        keyword: row.keys[0],
        searchVolume: null,
        cpcUsd: null,
        adsCompetition: null,
        organicDifficulty: null,
        intent: null,
        monthlySearchVolumes: [],
        sourceUpdatedAt: null,
        searchConsole: {
          clicks: row.clicks,
          impressions: row.impressions,
          averagePosition: row.position,
        },
      }));
      return {
        id: null,
        status: "succeeded",
        provider: GOOGLE_SEARCH_CONSOLE,
        capability: input.capability,
        country: null,
        language: null,
        items,
        observedAt: evidence?.observedAt ?? null,
        errorCode: null,
        adoptable: false,
        searchedPeriod: evidence
          ? { startDate: evidence.startDate, endDate: evidence.endDate }
          : null,
      };
    },
  );
}

async function researchRow(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  await seoSite(tx, scope, websiteId);
  const row = await tx.seoKeywordResearch.findFirst({
    where: { ...whereWebsite(scope, websiteId), id },
  });
  if (!row) throw new DomainError("SEO_KEYWORD_RESEARCH_NOT_FOUND", 404);
  return row;
}

function researchItems(row: ResearchRow) {
  if (
    row.status !== "succeeded" ||
    !row.observedAt ||
    +row.observedAt < Date.now() - resultRetentionDays * day
  )
    return [];
  return (row.result ?? []) as unknown as SeoKeywordObservation[];
}

export async function getKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const row = await researchRow(tx, scope, websiteId, id);
  const info = row.input as { country?: string; language?: string };
  const items = researchItems(row);
  return {
    id,
    status: row.status,
    provider: row.provider,
    capability: row.capability,
    country: info.country ?? null,
    language: info.language ?? null,
    items,
    observedAt: row.observedAt,
    errorCode: row.errorCode,
    adoptable: items.length > 0,
    estimatedCostMicros: row.estimatedCostMicros,
    actualCostMicros: row.actualCostMicros,
  };
}

export async function adoptKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  input: KeywordAdoptInput,
) {
  const row = await researchRow(tx, scope, websiteId, id);
  const available = new Map(
    researchItems(row).map((item) => [keywordKey(item.keyword), item]),
  );
  const requested = [...new Set(input.keywords.map(keywordKey))].map((key) =>
    available.get(key),
  );
  if (!row.observedAt || !requested.length || requested.some((item) => !item))
    throw new DomainError("SEO_KEYWORD_RESEARCH_SELECTION_INVALID", 409);
  const market = row.input as { country?: string; language?: string };
  const items = [];
  for (const observation of requested) {
    const entry = keywordEntry.parse({
      keyword: observation!.keyword,
      country: market.country,
      language: market.language,
      stage: input.stage,
    });
    items.push(
      await recordKeywordObservation(
        tx,
        scope,
        websiteId,
        entry,
        observation!,
        {
          researchId: id,
          provider: row.provider,
          capability: row.capability,
          observedAt: row.observedAt,
        },
      ),
    );
  }
  await audit(tx, scope, "seo.keyword_research_adopted", websiteId, {
    researchId: id,
    count: items.length,
  });
  return { items };
}

function errorCode(error: unknown) {
  return error instanceof DomainError
    ? error.code
    : "SEO_KEYWORD_RESEARCH_UNAVAILABLE";
}

async function finishBlocked(tx: DbTx, scope: Scope, id: string, code: string) {
  await tx.seoKeywordResearch.updateMany({
    where: { ...seoTenant(scope), id, status: "queued" },
    data: { status: "failed", errorCode: code, finishedAt: new Date() },
  });
}

async function budgetNotice(
  tx: DbTx,
  scope: Scope,
  reason: "limit" | "price" = "limit",
) {
  const language = (
    await tx.project.findFirst({
      where: { id: scope.projectId },
      select: { language: true },
    })
  )?.language;
  await notifyMembers(tx, scope, {
    userIds: [scope.userId],
    kind: "seo_keyword_budget_limit",
    severity: "warning",
    dedupeKey:
      "seo-keyword-budget:" +
      reason +
      ":" +
      new Date().toISOString().slice(0, 7),
    title:
      reason === "price"
        ? language === "de"
          ? "SEO-Provider hat mehr als veranschlagt berechnet"
          : "SEO provider charged more than the estimate"
        : language === "de"
          ? "SEO-Keyword-Budgetlimit erreicht"
          : "SEO keyword budget limit reached",
    link: "/p/" + scope.projectId + "/seo/costs",
  });
}

async function markUncertain(tx: DbTx, scope: Scope, id: string) {
  await tx.seoKeywordResearch.updateMany({
    where: { ...seoTenant(scope), id, status: "running" },
    data: {
      status: "uncertain",
      errorCode: "SEO_PROVIDER_REQUEST_UNCERTAIN",
      finishedAt: new Date(),
    },
  });
}

export const keywordResearchJob: JobDef = {
  queueClass: queue,
  concurrency: 2,
  leaseMs: 120_000,
  reportRetryExceptions: false,
  async onBlockedByPause(tx, job, scope) {
    await finishBlocked(tx, scope, job.resourceId, "PROJECT_PAUSED");
    await markUncertain(tx, scope, job.resourceId);
  },
  async onBlockedByModule(tx, job, scope) {
    await finishBlocked(tx, scope, job.resourceId, "SEO_DISABLED");
    await markUncertain(tx, scope, job.resourceId);
  },
  async onLeaseExpired(tx, scope, job) {
    // The durable running transition precedes transmission. After a lost
    // worker even an unknown receipt consumes the original reservation.
    await markUncertain(tx, scope, job.resourceId);
    if (job.attempts >= job.maxAttempts)
      await finishBlocked(
        tx,
        scope,
        job.resourceId,
        "SEO_KEYWORD_QUOTE_EXPIRED",
      );
  },
  async handler({ scope: worker, job, executionMode }) {
    const id = z.uuid().parse(job.resourceId);
    const txFor = <T>(run: (tx: DbTx) => Promise<T>) =>
      scoped(worker.workspaceId, worker.projectId, run);
    const attempt = await txFor(async (tx) => {
      const row = await tx.seoKeywordResearch.findFirst({
        where: { ...seoTenant(worker), id, status: "queued" },
      });
      if (!row) {
        if (job.attempts > 1) await markUncertain(tx, worker, id);
        return null;
      }
      let actor: Scope | undefined;
      try {
        if (executionMode !== "live")
          throw new DomainError("SEO_KEYWORD_TEST_MODE", 409);
        if (+row.createdAt < Date.now() - ageLimitMs)
          throw new DomainError("SEO_KEYWORD_QUOTE_EXPIRED", 409);
        actor = await currentSeoActor({ ...worker, userId: row.actorId });
        await requireSeoAccess(tx, actor, SEO_MANAGE);
        const project = await tx.project.findFirst({
          where: { id: actor.projectId },
          select: { paused: true },
        });
        if (project?.paused) throw new DomainError("PROJECT_PAUSED", 409);
        const input = keywordResearchInput.parse({
          ...(row.input as object),
          capability: row.capability,
        });
        const context = await paidContext(tx, actor, row.websiteId, input);
        if (
          row.requestHash !== context.hash ||
          row.estimatedCostMicros !== context.estimate
        )
          throw new DomainError("SEO_KEYWORD_ESTIMATE_CHANGED", 409);
        const connection = await keywordConnection(tx, actor, true);
        if (
          !connection.credentials ||
          connection.id !== row.connectionId ||
          connection.version !== row.credentialVersion
        )
          throw new DomainError(
            "SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED",
            409,
          );
        const at = new Date();
        const budgetMonth = await reserveKeywordBudget(
          tx,
          actor,
          row.websiteId,
          row.estimatedCostMicros,
          at,
        );
        await tx.seoKeywordResearch.update({
          where: { id },
          data: { status: "running", budgetMonth, observedAt: at },
        });
        return {
          row,
          actor,
          budgetMonth,
          input,
          normalized: context.normalized,
          credentials: connection.credentials,
        };
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        await finishBlocked(tx, worker, id, errorCode(error));
        if (actor && error.code === "SEO_KEYWORD_BUDGET_LIMIT")
          await budgetNotice(tx, actor);
        return { blocked: error.code } as const;
      }
    });
    if (!attempt) return;
    if ("blocked" in attempt)
      return { status: "failed", errorCode: attempt.blocked ?? null };
    let result: SeoKeywordResult | null = null;
    let failure: SeoKeywordProviderError | null = null;
    try {
      result = await provider().execute(
        attempt.input.capability,
        attempt.normalized,
        attempt.credentials,
        id,
      );
    } catch (error) {
      failure =
        error instanceof SeoKeywordProviderError
          ? error
          : new SeoKeywordProviderError(
              "SEO_PROVIDER_REQUEST_UNCERTAIN",
              "ambiguous",
            );
    }
    const status = result
      ? "succeeded"
      : failure?.disposition === "ambiguous"
        ? "uncertain"
        : "failed";
    const actual =
      result?.actualCostMicros ??
      failure?.actualCostMicros ??
      (failure?.disposition === "not_sent" ? 0 : null);
    const priceDrift =
      actual !== null && actual > attempt.row.estimatedCostMicros;
    const outcomeCode = priceDrift
      ? "SEO_KEYWORD_PRICE_DRIFT"
      : (failure?.code ?? null);
    await txFor(async (tx) => {
      const updated = await tx.seoKeywordResearch.updateMany({
        where: { ...seoTenant(attempt.actor), id, status: "running" },
        data: {
          status,
          actualCostMicros: actual,
          errorCode: outcomeCode,
          providerTaskId: result?.providerTaskId ?? failure?.providerTaskId,
          ...(result
            ? { result: result.items, observedAt: new Date(result.observedAt) }
            : {}),
          finishedAt: new Date(),
        },
      });
      if (!updated.count) return;
      await settleKeywordBudget(
        tx,
        attempt.actor,
        attempt.row.websiteId,
        attempt.budgetMonth,
        attempt.row.estimatedCostMicros,
        actual,
      );
      if (priceDrift) await budgetNotice(tx, attempt.actor, "price");
      await audit(
        tx,
        attempt.actor,
        "seo.keyword_research_settled",
        attempt.row.websiteId,
        {
          researchId: id,
          status,
          actualCostMicros: actual,
          priceDrift,
        },
      );
    });
    return {
      status: status === "succeeded" && !priceDrift ? "succeeded" : "failed",
      errorCode: outcomeCode,
    };
  },
};

export const keywordRetentionTask: PeriodicTask = {
  name: "seo-keyword-retention",
  retentionWhileDisabled: true,
  async run(scope) {
    const now = Date.now();
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const key = seoTenant(scope);
      await tx.seoKeywordResearch.updateMany({
        where: {
          ...key,
          status: "queued",
          createdAt: { lt: new Date(now - ageLimitMs) },
        },
        data: {
          status: "failed",
          errorCode: "SEO_KEYWORD_QUOTE_EXPIRED",
          finishedAt: new Date(now),
        },
      });
      await tx.seoKeywordResearch.updateMany({
        where: {
          ...key,
          status: "running",
          observedAt: { lt: new Date(now - 180_000) },
        },
        data: {
          status: "uncertain",
          errorCode: "SEO_PROVIDER_REQUEST_UNCERTAIN",
          finishedAt: new Date(now),
        },
      });
      const site = await tx.seoWebsite.findFirst({
        where: key,
        select: { id: true },
        orderBy: { id: "asc" },
      });
      if (!site) return { status: "ok", wakeAt: new Date(now + day) };
      const marker = { ...key, websiteId: site.id, kind: "keyword_retention" };
      const today = new Date(now).toISOString().slice(0, 10);
      const nextDay = new Date((Math.floor(now / day) + 1) * day);
      if (
        await tx.seoSnapshot.findFirst({
          where: { ...marker, key: today },
          select: { key: true },
        })
      )
        return { status: "ok", wakeAt: nextDay };
      await tx.seoKeywordResearch.updateMany({
        where: {
          ...key,
          finishedAt: { lt: new Date(now - resultRetentionDays * day) },
          input: { not: {} },
        },
        data: { input: {}, result: [] },
      });
      await tx.seoKeywordResearch.deleteMany({
        where: {
          ...key,
          finishedAt: { lt: new Date(now - ledgerRetentionDays * day) },
        },
      });
      const cutoff = new Date(now - keywordObservationDays * day);
      const expired = await tx.seoKeyword.findMany({
        where: {
          ...key,
          measurements: {
            some: { observedAt: { lt: cutoff } },
            none: { observedAt: { gte: cutoff } },
          },
        },
        take: 100,
      });
      for (const row of expired) {
        const { opportunityScore, opportunityPoints, opportunityWeight } =
          storedOpportunity(row, null);
        // Keep modification timestamps reserved for user and ingestion activity.
        await tx.seoKeyword.update({
          where: { id: row.id },
          data: {
            opportunityScore,
            opportunityPoints,
            opportunityWeight,
            updatedAt: row.updatedAt,
          },
        });
      }
      const expiredAll = expired.length < 100;
      await tx.seoKeywordMeasurement.deleteMany({
        where: {
          ...key,
          observedAt: { lt: cutoff },
          ...(expiredAll
            ? {}
            : {
                OR: [
                  { keywordId: { in: expired.map(({ id }) => id) } },
                  {
                    keyword: {
                      measurements: { some: { observedAt: { gte: cutoff } } },
                    },
                  },
                ],
              }),
        },
      });
      await tx.seoKeywordBudgetMonth.deleteMany({
        where: {
          workspaceId: scope.workspaceId,
          OR: [{ projectId: scope.projectId }, { projectId: null }],
          month: {
            lt: new Date(now - ledgerRetentionDays * day)
              .toISOString()
              .slice(0, 7),
          },
        },
      });
      if (!expiredAll) return { status: "ok", wakeAt: new Date(now + 60_000) };
      await tx.seoSnapshot.deleteMany({ where: marker });
      await tx.seoSnapshot.create({
        data: {
          ...marker,
          key: today,
          provider: "internal",
          bindingId: site.id,
          value: {},
          fetchedAt: new Date(now),
        },
      });
      return { status: "ok", wakeAt: nextDay };
    });
  },
};
