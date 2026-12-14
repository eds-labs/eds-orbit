import { createHash } from "node:crypto";
import { z } from "zod";
import {
  Prisma,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { JobDef, PeriodicTask } from "../../platform/jobs/types.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import { entitlementsFor } from "../../platform/entitlements/entitlements.ts";
import { advancedSeoCapability } from "./advanced-contract.ts";
import { prepareAdvancedExecution } from "./advanced-research.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";
import { audit, exception, DomainError } from "../../shared.ts";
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
import { competitiveCapability } from "./competitive-contract.ts";
import {
  prepareCompetitiveExecution,
  projectCompetitiveResult,
  recoverCompetitiveProjections,
} from "./competitive-research.ts";
import { rankRetentionDays } from "./competitive-store.ts";
import { savedQueryEvidence } from "./keyword-visibility.ts";
import {
  assertSeoProviderPrice,
  enqueuePaidResearch,
  paidSeoResearchQueue,
} from "./paid-research-store.ts";
import {
  DATAFORSEO,
  DATAFORSEO_PRICING_VERSION,
  GOOGLE_SEARCH_CONSOLE,
  SeoKeywordProviderError,
  seoKeywordProvider,
  seoKeywordOperations,
  type SeoKeywordInput,
  type SeoKeywordObservation,
  type SeoProviderCost,
} from "./provider/index.ts";

const day = 86_400_000;
const resultRetentionDays = 30;
export const maxAnalyzedResearchRuns = 8;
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
  await assertSeoProviderPrice(
    tx,
    scope,
    DATAFORSEO,
    connection.id,
    DATAFORSEO_PRICING_VERSION,
  );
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
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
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
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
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
  return enqueuePaidResearch(tx, scope, websiteId, {
    provider: DATAFORSEO,
    capability: input.capability,
    pricingVersion: DATAFORSEO_PRICING_VERSION,
    requestHash: hash,
    connectionId: connection.id,
    credentialVersion: connection.version,
    idempotencyKey: input.idempotencyKey,
    input: normalized,
    estimatedCostMicros: estimate,
    cacheTtlMs,
  });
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
      await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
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

async function keywordResearchRetention(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  const entitlement = await requireSeoAccess(
    tx,
    scope,
    SEO_MANAGE,
    "professional",
  );
  await seoSite(tx, scope, websiteId);
  return researchEvidenceDays(entitlement, resultRetentionDays);
}

/** Use one access check and one scoped query for every requested run. */
async function keywordResearchRows(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  researchIds: readonly string[],
) {
  if (!researchIds.length || researchIds.length > maxAnalyzedResearchRuns)
    throw new DomainError("SEO_KEYWORD_RESEARCH_SELECTION_INVALID", 409);
  const ids = [...new Set(researchIds)];
  const days = await keywordResearchRetention(tx, scope, websiteId);
  const rows = await tx.seoKeywordResearch.findMany({
    where: {
      ...whereWebsite(scope, websiteId),
      id: { in: ids },
      capability: { in: [...seoKeywordOperations] },
    },
  });
  if (rows.length !== ids.length)
    throw new DomainError("SEO_KEYWORD_RESEARCH_NOT_FOUND", 404);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { rows: ids.map((id) => byId.get(id)!), days };
}

function isRetainedResearch(
  row: Pick<ResearchRow, "status" | "observedAt">,
  days: number,
) {
  return (
    days > 0 &&
    row.status === "succeeded" &&
    row.observedAt !== null &&
    +row.observedAt >= Date.now() - days * day
  );
}

function researchItems(row: ResearchRow, days: number) {
  return isRetainedResearch(row, days) && Array.isArray(row.result)
    ? (row.result as unknown as SeoKeywordObservation[])
    : [];
}

type ResearchHistoryRow = Pick<
  ResearchRow,
  | "id"
  | "status"
  | "provider"
  | "capability"
  | "createdAt"
  | "observedAt"
  | "errorCode"
> & {
  country: string | null;
  language: string | null;
  sourceLabel: string | null;
  resultCount: number;
};

export async function listKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  { limit, offset }: { limit: number; offset: number },
) {
  const days = await keywordResearchRetention(tx, scope, websiteId);
  const filter = Prisma.sql`
    "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
    AND "websiteId" = ${websiteId}::uuid AND "capability" IN (${Prisma.join([...seoKeywordOperations])})
  `;
  const [rows, [count]] = await Promise.all([
    tx.$queryRaw<ResearchHistoryRow[]>`
      SELECT id, status, provider, capability, "createdAt", "observedAt", "errorCode",
        input ->> 'country' AS country,
        input ->> 'language' AS language,
        CASE input #>> '{source,type}'
          WHEN 'keywords' THEN input #>> '{source,keywords,0}'
          WHEN 'domain' THEN input #>> '{source,domain}'
          WHEN 'url' THEN input #>> '{source,url}'
        END AS "sourceLabel",
        CASE WHEN jsonb_typeof(result) = 'array' THEN jsonb_array_length(result)
          ELSE 0 END AS "resultCount"
      FROM "SeoKeywordResearch"
      WHERE ${filter}
      ORDER BY "createdAt" DESC, id DESC
      LIMIT ${limit} OFFSET ${offset}
    `,
    tx.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM "SeoKeywordResearch" WHERE ${filter}
    `,
  ]);
  return {
    items: rows.map((row) => {
      const resultCount = isRetainedResearch(row, days) ? row.resultCount : 0;
      return { ...row, resultCount, hasRetainedResults: resultCount > 0 };
    }),
    total: count?.total ?? 0,
  };
}

function keywordResearchResult(row: ResearchRow, days: number) {
  const items = researchItems(row, days);
  const info = items.length
    ? (row.input as { country?: string; language?: string })
    : null;
  return {
    id: row.id,
    status: row.status,
    provider: row.provider,
    capability: row.capability,
    country: info?.country ?? null,
    language: info?.language ?? null,
    items,
    observedAt: row.observedAt,
    errorCode: row.errorCode,
    adoptable: items.length > 0,
    estimatedCostMicros: row.estimatedCostMicros,
    actualCostMicros: row.actualCostMicros,
  };
}

export async function getKeywordResearchBatch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  researchIds: readonly string[],
) {
  const { rows, days } = await keywordResearchRows(
    tx,
    scope,
    websiteId,
    researchIds,
  );
  return rows.map((row) => keywordResearchResult(row, days));
}

export async function getKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  return (await getKeywordResearchBatch(tx, scope, websiteId, [id]))[0]!;
}

export async function adoptKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  input: KeywordAdoptInput,
) {
  const { rows, days } = await keywordResearchRows(tx, scope, websiteId, [id]);
  const row = rows[0]!;
  const available = new Map(
    researchItems(row, days).map((item) => [keywordKey(item.keyword), item]),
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
    severity: "attention",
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

type PaidExecution = () => Promise<{
  receipt: SeoProviderCost;
  data: import("../../../../../packages/db/src/index.ts").Prisma.InputJsonValue;
  needsProjection?: boolean;
}>;

async function preparePaidExecution(
  tx: DbTx,
  actor: Scope,
  row: ResearchRow,
): Promise<PaidExecution> {
  if (advancedSeoCapability.safeParse(row.capability).success)
    return prepareAdvancedExecution(tx, actor, row);
  if (competitiveCapability.safeParse(row.capability).success) {
    const prepared = await prepareCompetitiveExecution(tx, actor, row);
    return async () => {
      const result = await prepared.execute();
      return { ...result, needsProjection: prepared.needsProjection };
    };
  }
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
    throw new DomainError("SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED", 409);
  const credentials = connection.credentials;
  return async () => {
    const result = await provider().execute(
      input.capability,
      context.normalized,
      credentials,
      row.id,
    );
    return { receipt: result, data: result.items };
  };
}

const advancedConnectionErrors = new Set([
  "SEO_PROVIDER_INVALID_CREDENTIALS",
  "SEO_PROVIDER_PAYMENT_REQUIRED",
  "SEO_KEYWORD_PROVIDER_DISABLED",
  "SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED",
]);
async function notifyAdvancedProviderFailure(
  tx: DbTx,
  scope: Scope,
  row: ResearchRow,
  code: string,
) {
  if (!advancedConnectionErrors.has(code)) return;
  await exception(tx, scope, code, row.id);
  await notifyMembers(tx, scope, {
    kind: "seo_strategy_provider",
    title: "SEO research provider requires attention",
    userIds: [scope.userId],
    link:
      "/p/" +
      scope.projectId +
      "/seo/keyword-providers?website=" +
      row.websiteId,
    dedupeKey: "seo:advanced:provider:" + row.id,
  });
}

export const keywordResearchJob: JobDef = {
  queueClass: paidSeoResearchQueue,
  concurrency: 2,
  leaseMs: 165_000,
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
        await requireSeoAccess(
          tx,
          actor,
          SEO_MANAGE,
          advancedSeoCapability.safeParse(row.capability).success
            ? "advanced"
            : "professional",
        );
        const project = await tx.project.findFirst({
          where: { id: actor.projectId },
          select: { paused: true },
        });
        if (project?.paused) throw new DomainError("PROJECT_PAUSED", 409);
        const execute = await preparePaidExecution(tx, actor, row);
        const at = new Date();
        const budgetMonth = await reserveKeywordBudget(
          tx,
          actor,
          row.websiteId,
          row.estimatedCostMicros,
          at,
          row.capability === "aiSearchVisibility",
        );
        await tx.seoKeywordResearch.update({
          where: { id },
          data: { status: "running", budgetMonth, observedAt: at },
        });
        return { row, actor, budgetMonth, execute };
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        await finishBlocked(tx, worker, id, errorCode(error));
        return {
          blocked: error.code,
          advancedProviderNotice:
            actor && advancedSeoCapability.safeParse(row.capability).success
              ? { actor, row }
              : null,
          noticeActor:
            actor && error.code === "SEO_KEYWORD_BUDGET_LIMIT" ? actor : null,
        } as const;
      }
    });
    if (!attempt) return;
    if ("blocked" in attempt) {
      if (attempt.noticeActor)
        await txFor((tx) => budgetNotice(tx, attempt.noticeActor!)).catch(
          () => {
            // The rejected run remains durable even when optional delivery is unavailable.
          },
        );
      if (attempt.advancedProviderNotice)
        await txFor((tx) =>
          notifyAdvancedProviderFailure(
            tx,
            attempt.advancedProviderNotice!.actor,
            attempt.advancedProviderNotice!.row,
            attempt.blocked ?? "",
          ),
        ).catch(() => undefined);
      return { status: "failed", errorCode: attempt.blocked ?? null };
    }
    let result: Awaited<ReturnType<PaidExecution>> | null = null;
    let failure: SeoKeywordProviderError | null = null;
    try {
      result = await attempt.execute();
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
      result?.receipt.actualCostMicros ??
      failure?.actualCostMicros ??
      (failure?.disposition === "not_sent" ? 0 : null);
    const priceDrift =
      actual !== null && actual > attempt.row.estimatedCostMicros;
    const outcomeCode = priceDrift
      ? "SEO_KEYWORD_PRICE_DRIFT"
      : (failure?.code ?? null);
    const settled = await txFor(async (tx) => {
      const updated = await tx.seoKeywordResearch.updateMany({
        where: {
          ...seoTenant(attempt.actor),
          id,
          status: { in: ["running", "uncertain"] },
        },
        data: {
          status,
          projectionPending: result?.needsProjection ?? false,
          actualCostMicros: actual,
          errorCode: outcomeCode,
          providerTaskId:
            result?.receipt.providerTaskId ?? failure?.providerTaskId,
          ...(result
            ? {
                result: result.data,
                observedAt: new Date(result.receipt.observedAt),
              }
            : {}),
          finishedAt: new Date(),
        },
      });
      if (!updated.count) return false;
      await settleKeywordBudget(
        tx,
        attempt.actor,
        attempt.row.websiteId,
        attempt.budgetMonth,
        attempt.row.estimatedCostMicros,
        actual,
      );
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
      return true;
    });
    if (
      settled &&
      outcomeCode &&
      advancedSeoCapability.safeParse(attempt.row.capability).success
    )
      await txFor((tx) =>
        notifyAdvancedProviderFailure(
          tx,
          attempt.actor,
          attempt.row,
          outcomeCode,
        ),
      ).catch(() => undefined);
    if (settled && priceDrift) {
      await txFor((tx) => budgetNotice(tx, attempt.actor, "price")).catch(
        () => {
          // A notification outage must not undo the provider receipt and drift flag.
        },
      );
    }
    if (settled && result?.needsProjection) {
      await projectCompetitiveResult(attempt.actor, id).catch(() => {
        // Confirmed spend is durable. The periodic worker retries the local projection.
      });
    }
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
    await recoverCompetitiveProjections(scope);
    const now = Date.now();
    const entitlements = await entitlementsFor(scope.workspaceId);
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
      await tx.seoRankObservation.deleteMany({
        where: {
          ...key,
          observedAt: {
            lt: new Date(
              now - researchEvidenceDays(entitlements, rankRetentionDays) * day,
            ),
          },
        },
      });
      await tx.seoKeywordResearch.updateMany({
        where: {
          ...key,
          finishedAt: {
            lt: new Date(
              now -
                researchEvidenceDays(entitlements, resultRetentionDays) * day,
            ),
          },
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
      const cutoff = new Date(
        now - researchEvidenceDays(entitlements, keywordObservationDays) * day,
      );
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
