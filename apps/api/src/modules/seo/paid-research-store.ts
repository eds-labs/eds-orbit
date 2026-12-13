import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { audit, DomainError } from "../../shared.ts";
import { seoTenant } from "./intelligence-store.ts";

export const paidSeoResearchQueue = "seo_keyword_research";
export type PaidResearchRow = Awaited<
  ReturnType<DbTx["seoKeywordResearch"]["findFirstOrThrow"]>
>;
type PaidResearchInput = Pick<
  PaidResearchRow,
  | "provider"
  | "capability"
  | "pricingVersion"
  | "requestHash"
  | "estimatedCostMicros"
> & {
  connectionId: string;
  credentialVersion: number;
  input: Prisma.InputJsonValue;
  idempotencyKey?: string;
  cacheTtlMs: number;
};

export async function assertSeoProviderPrice(
  tx: DbTx,
  scope: Scope,
  provider: string,
  connectionId: string,
  pricingVersion: string,
) {
  const drift = await tx.seoKeywordResearch.findFirst({
    where: {
      ...seoTenant(scope),
      provider,
      connectionId,
      pricingVersion,
      errorCode: "SEO_KEYWORD_PRICE_DRIFT",
    },
    select: { id: true },
  });
  if (drift) throw new DomainError("SEO_KEYWORD_PRICE_DRIFT", 409);
}

export async function enqueuePaidResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  request: PaidResearchInput,
) {
  const key = { ...seoTenant(scope), websiteId };
  const { idempotencyKey, cacheTtlMs, ...stored } = request;
  if (idempotencyKey) {
    const old = await tx.seoKeywordResearch.findFirst({
      where: {
        ...key,
        OR: [
          { idempotencyKey },
          { reusedRequestKeys: { has: idempotencyKey } },
        ],
      },
    });
    if (old) {
      if (old.requestHash !== stored.requestHash)
        throw new DomainError("SEO_KEYWORD_IDEMPOTENCY_CONFLICT", 409);
      return { id: old.id, status: old.status };
    }
  }
  const cutoff = new Date(Date.now() - cacheTtlMs);
  const hit = await tx.seoKeywordResearch.findFirst({
    where: {
      ...key,
      requestHash: stored.requestHash,
      OR: [
        { status: { in: ["queued", "running"] } },
        ...(cacheTtlMs
          ? [
              { status: "uncertain", finishedAt: { gte: cutoff } },
              { status: "succeeded", observedAt: { gte: cutoff } },
            ]
          : []),
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  if (hit) {
    if (idempotencyKey) {
      if (hit.reusedRequestKeys.length >= 1000)
        throw new DomainError("SEO_KEYWORD_RESEARCH_DEDUPE_LIMIT", 429);
      await tx.seoKeywordResearch.update({
        where: { id: hit.id },
        data: { reusedRequestKeys: { push: idempotencyKey } },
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
      ...stored,
      idempotencyKey,
      status: "queued",
      actorId: scope.userId,
    },
  });
  await enqueue(
    tx,
    scope,
    paidSeoResearchQueue,
    row.id,
    "seo-keyword:" + row.id,
  );
  await audit(tx, scope, "seo.keyword_research_requested", websiteId, {
    researchId: row.id,
    provider: row.provider,
    capability: row.capability,
    estimate: row.estimatedCostMicros,
  });
  return { id: row.id, status: row.status };
}
