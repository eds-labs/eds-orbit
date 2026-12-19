import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type articleMarginInput,
  articleMarginProjection,
  articleMarginRevision,
} from "../../../../../packages/schemas/src/sales-article-prices.ts";
import type { SalesPriceRuleInput } from "../../../../../packages/schemas/src/sales-pricing.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { decimalToMicros } from "../../../../../packages/money/src/index.ts";

type MarginInput = z.output<typeof articleMarginInput>;
export type MarginRevision = z.output<typeof articleMarginRevision>;

function articleMarginScope(scope: Scope, articleId: string, currency: string) {
  return {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    articleId,
    currency,
  };
}

function marginView(
  row: Omit<
    MarginRevision,
    "recordedAt" | "costBasis" | "mode" | "currency"
  > & {
    recordedAt: Date;
    costBasis: string;
    mode: string;
    currency: string;
  },
) {
  const {
    currency,
    costBasis,
    version,
    mode,
    reason,
    minimumMarginBasisPoints,
    recordedAt,
    recordedBy,
  } = row;
  return articleMarginRevision.parse({
    currency,
    costBasis,
    version,
    mode,
    reason,
    minimumMarginBasisPoints,
    recordedBy,
    recordedAt: recordedAt.toISOString(),
  });
}

export async function readArticleMarginPolicy(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  currency: string,
) {
  const row = await tx.salesArticleMarginRevision.findFirst({
    where: articleMarginScope(scope, articleId, currency),
    orderBy: { version: "desc" },
  });
  return row ? marginView(row) : null;
}

function lockArticleMargin(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  currency: string,
) {
  const key = `sales:article-margin:${scope.workspaceId}:${scope.projectId}:${articleId}:${currency}`;
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function appendArticleMarginPolicy(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: MarginInput,
) {
  const { requestId, currency, expectedVersion, ...definition } = input;
  const where = articleMarginScope(scope, articleId, currency);
  await lockArticleMargin(tx, scope, articleId, currency);
  const requestHash = hash({ articleId, input });
  const replay = await tx.salesArticleMarginRevision.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      requestId,
    },
  });
  if (replay) {
    if (replay.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return marginView(replay);
  }
  const current = await readArticleMarginPolicy(tx, scope, articleId, currency);
  if ((current?.version ?? null) !== expectedVersion)
    throw new DomainError("VERSION_CONFLICT", 409);
  const saved = await tx.salesArticleMarginRevision.create({
    data: {
      ...where,
      ...definition,
      id: randomUUID(),
      requestId,
      requestHash,
      recordedBy: scope.userId,
      version: (current?.version ?? 0) + 1,
    },
  });
  await audit(tx, scope, "sales.article_margin.versioned", saved.id);
  return marginView(saved);
}

/** Article price publications and policy versions take the same scoped lock. */
export async function lockPriceRulePolicies(
  tx: DbTx,
  scope: Scope,
  inputs: readonly SalesPriceRuleInput[],
) {
  const candidates = new Map<string, { articleId: string; currency: string }>();
  for (const { articleId, currency, archived, value } of inputs) {
    if (articleId && !archived && value.kind === "price") {
      candidates.set(`${articleId}:${currency}`, { articleId, currency });
    }
  }
  const policies = new Map<string, MarginRevision | null>();
  for (const key of [...candidates.keys()].sort()) {
    const { articleId, currency } = candidates.get(key)!;
    await lockArticleMargin(tx, scope, articleId, currency);
    policies.set(
      key,
      await readArticleMarginPolicy(tx, scope, articleId, currency),
    );
  }
  return policies;
}

export function projectArticleMargin(
  policy: MarginRevision | null,
  amount: string | null,
  cost: readonly [bigint, bigint] | null,
): z.output<typeof articleMarginProjection> | undefined {
  if (!policy) return;
  const { version, costBasis, minimumMarginBasisPoints, mode } = policy;
  const price = amount === null ? 0n : decimalToMicros(amount);
  const meets =
    cost !== null &&
    price > 0n &&
    (price * cost[1] - cost[0]) * 10_000n >=
      price * cost[1] * BigInt(minimumMarginBasisPoints);
  return {
    version,
    costBasis,
    minimumMarginBasisPoints,
    mode,
    outcome:
      mode === "off"
        ? "off"
        : cost === null || price <= 0n
          ? "unavailable"
          : meets
            ? "pass"
            : mode === "warn"
              ? "warning"
              : "blocked",
  };
}
