import { authDb, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSite, seoTenant } from "./intelligence-store.ts";
import type { SeoBudgetInput } from "./keyword-contract.ts";
import { seoLicense } from "./seo-licensing.ts";
import { SEO_MANAGE } from "./permissions.ts";

const budgetLevels = ["organization", "project", "website"] as const;
const monthOf = (date: Date) => date.toISOString().slice(0, 7);
type Level = (typeof budgetLevels)[number];

function budgetScope(scope: Scope, websiteId: string, level: Level) {
  const org = level === "organization";
  const site = level === "website";
  return {
    workspaceId: scope.workspaceId,
    scopeKey: org
      ? "organization"
      : site
        ? "website:" + websiteId
        : "project:" + scope.projectId,
    projectId: org ? null : scope.projectId,
    websiteId: site ? websiteId : null,
  };
}

async function lockBudgets(tx: DbTx, scope: Scope) {
  // All project transactions take their own project lock first. Every SEO
  // budget writer then takes this one workspace lock, never a second project lock.
  const key = "seo-keyword-budget:" + scope.workspaceId;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

async function budgetSnapshot(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  month: string,
) {
  return Promise.all(
    budgetLevels.map(async (level) => {
      const key = budgetScope(scope, websiteId, level);
      const [budget, usage] = await Promise.all([
        tx.seoKeywordBudget.findFirst({ where: key }),
        tx.seoKeywordBudgetMonth.findFirst({ where: { ...key, month } }),
      ]);
      const reserved = usage?.reservedMicros ?? 0n;
      const settled = usage?.settledMicros ?? 0n;
      return {
        level,
        key,
        limit: budget?.limitMicros ?? null,
        reserved,
        settled,
        geoSamples: usage?.geoSamples ?? 0,
      };
    }),
  );
}

export async function reserveKeywordBudget(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  estimate: number,
  at: Date,
  geoSample = false,
) {
  await lockBudgets(tx, scope);
  const month = monthOf(at);
  const amount = BigInt(estimate);
  const rights = await requireSeoAccess(tx, scope, SEO_MANAGE, geoSample ? "advanced" : "professional");
  const limits = seoLicense(rights).limits;
  const budgets = await budgetSnapshot(tx, scope, websiteId, month);
  const organization = budgets.find(({ level }) => level === "organization")!;
  if (limits.providerMonthlyMicros !== null &&
    organization.reserved + organization.settled + amount > BigInt(limits.providerMonthlyMicros))
    throw new DomainError("SEO_KEYWORD_BUDGET_LIMIT", 409);
  if (geoSample && limits.geoSamplesPerMonth !== null && organization.geoSamples >= limits.geoSamplesPerMonth)
    throw new DomainError("SEO_GEO_SAMPLE_LIMIT", 409);
  if (budgets.some(({ level, limit }) => level !== "website" && limit === null))
    throw new DomainError("SEO_KEYWORD_BUDGET_REQUIRED", 409);
  if (
    budgets.some(
      ({ limit, reserved, settled }) =>
        limit !== null && reserved + settled + amount > limit,
    )
  )
    throw new DomainError("SEO_KEYWORD_BUDGET_LIMIT", 409);

  // The number of recently admitted calls is independent of request HTTP rates.
  // Read only run metadata and charge slots exclusively inside the scope lock.
  const recent = await tx.seoKeywordResearch.count({
    where: {
      ...seoTenant(scope),
      budgetMonth: { not: null },
      observedAt: { gte: new Date(+at - 60_000) },
    },
  });
  if (recent >= 10)
    throw new DomainError("SEO_KEYWORD_PROVIDER_RATE_LIMIT", 429);
  for (const { key, level } of budgets) {
    const increment = geoSample && level === "organization" ? 1 : 0;
    await tx.seoKeywordBudgetMonth.upsert({
      where: {
        workspaceId_scopeKey_month: {
          workspaceId: key.workspaceId,
          scopeKey: key.scopeKey,
          month,
        },
      },
      create: { ...key, month, reservedMicros: amount, geoSamples: increment },
      update: { reservedMicros: { increment: amount }, geoSamples: { increment } },
    });
  }
  return month;
}

export async function settleKeywordBudget(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  month: string,
  estimate: number,
  actual: number | null,
) {
  if (actual === null) return;
  await lockBudgets(tx, scope);
  for (const level of budgetLevels) {
    const { workspaceId, scopeKey } = budgetScope(scope, websiteId, level);
    await tx.seoKeywordBudgetMonth.update({
      where: { workspaceId_scopeKey_month: { workspaceId, scopeKey, month } },
      data: {
        reservedMicros: { decrement: BigInt(estimate) },
        settledMicros: { increment: BigInt(actual) },
      },
    });
  }
}

export async function keywordCosts(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  limit: number,
  offset: number,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  await seoSite(tx, scope, websiteId);
  const month = monthOf(new Date());
  const where = { ...seoTenant(scope), websiteId };
  const [snapshot, history, total, summary] = await Promise.all([
    budgetSnapshot(tx, scope, websiteId, month),
    tx.seoKeywordResearch.findMany({
      where,
      take: limit,
      skip: offset,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        provider: true,
        capability: true,
        pricingVersion: true,
        status: true,
        estimatedCostMicros: true,
        actualCostMicros: true,
        budgetMonth: true,
        errorCode: true,
        createdAt: true,
        finishedAt: true,
      },
    }),
    tx.seoKeywordResearch.count({ where }),
    tx.$queryRaw<
      Array<{
        provider: string;
        capability: string;
        settled: bigint;
        unconfirmed: bigint;
        requests: number;
      }>
    >`
      SELECT provider, capability, COALESCE(SUM("actualCostMicros"), 0)::bigint AS settled,
        COALESCE(SUM("estimatedCostMicros") FILTER (WHERE "actualCostMicros" IS NULL), 0)::bigint AS unconfirmed,
        COUNT(*)::int AS requests
      FROM "SeoKeywordResearch"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
        AND "websiteId" = ${websiteId}::uuid AND "budgetMonth" = ${month}
      GROUP BY provider, capability
      ORDER BY provider, capability
    `,
  ]);
  return {
    month,
    budgets: snapshot.map(({ level, limit: max, reserved, settled }) => ({
      level,
      limitMicros: max === null ? null : Number(max),
      usedMicros: Number(reserved + settled),
      reservedMicros: Number(reserved),
      settledMicros: Number(settled),
      thresholdReached: max !== null && reserved + settled >= max,
    })),
    summary: summary.map(
      ({ provider, capability, settled, unconfirmed, requests }) => ({
        provider,
        capability,
        settledMicros: Number(settled),
        reservedMicros: Number(unconfirmed),
        requests,
      }),
    ),
    items: history,
    total,
  };
}

export async function saveKeywordBudget(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: SeoBudgetInput,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  await seoSite(tx, scope, websiteId);
  if (
    input.level === "organization" &&
    !(await authDb.workspaceMember.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        role: "owner",
      },
    }))
  )
    throw new DomainError("SEO_ORGANIZATION_OWNER_REQUIRED", 403);
  const key = budgetScope(scope, websiteId, input.level);
  await lockBudgets(tx, scope);
  if (input.limitMicros === null) {
    await tx.seoKeywordBudget.deleteMany({ where: key });
  } else {
    const limitMicros = BigInt(input.limitMicros);
    await tx.seoKeywordBudget.upsert({
      where: {
        workspaceId_scopeKey: {
          workspaceId: key.workspaceId,
          scopeKey: key.scopeKey,
        },
      },
      create: { ...key, limitMicros },
      update: { limitMicros },
    });
  }
  await audit(tx, scope, "seo.keyword_budget_saved", websiteId, {
    level: input.level,
  });
  return { level: input.level, limitMicros: input.limitMicros };
}
