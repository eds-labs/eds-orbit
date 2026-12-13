import type { AdvancedProviderPort } from "./advanced-contract.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import {
  type BacklinkProviderInput,
  type BacklinkRequest,
  backlinkCapability,
  backlinkRequest,
  backlinkResult,
  backlinkSavedQuery,
} from "./advanced-backlink-contract.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  DAY_MS,
  seoSite,
  seoTenant,
  shiftSeoDay,
} from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  DATAFORSEO_BACKLINK_PRICING_VERSION,
  estimateDataForSeoBacklinks,
  executeDataForSeoBacklinks,
} from "./provider/advanced-backlink-dataforseo.ts";
import { DATAFORSEO, dataForSeoDomain } from "./provider/dataforseo.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";
import { z } from "zod";

function providerDomain(value: string) {
  try {
    return dataForSeoDomain(value).replace(/^www\./, "");
  } catch {
    throw new DomainError("SEO_BACKLINK_DOMAIN_REQUIRED", 422);
  }
}

async function scopedCompetitor(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const competitor = await tx.seoCompetitor.findFirst({
    where: { ...seoTenant(scope), websiteId, id, status: "active" },
    select: { domain: true, id: true },
  });
  if (!competitor) throw new DomainError("SEO_COMPETITOR_NOT_FOUND", 404);
  return providerDomain(competitor.domain);
}

async function resolvedBacklinkInput(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  request: BacklinkRequest,
): Promise<BacklinkProviderInput> {
  const site = await seoSite(tx, scope, websiteId);
  const domain = providerDomain(new URL(site.url).hostname);
  const competitor = request.competitorId
    ? await scopedCompetitor(tx, scope, websiteId, request.competitorId)
    : null;
  if (competitor === domain)
    throw new DomainError("SEO_COMPETITOR_OWN_DOMAIN", 400);
  const page = request.page ? seoPageUrl(request.page, site.url) : null;
  if (request.page && (!page || /\*|%2a/i.test(page)))
    throw new DomainError("SEO_CONTENT_URL_OUTSIDE_WEBSITE", 422);
  const today = new Date().toISOString().slice(0, 10);
  const to = request.endDate ?? today;
  if (to > today) throw new DomainError("SEO_BACKLINK_INVALID_PERIOD", 422);
  const from = shiftSeoDay(to, -(request.days ?? 90) + 1);
  // Before May 2021 the history endpoint returns placeholders for new/lost counts.
  if (request.mode === "history" && from < "2021-05-01")
    throw new DomainError("SEO_BACKLINK_INVALID_PERIOD", 422);
  return {
    domain,
    competitor,
    target: page ?? competitor ?? domain,
    scope: page ? "page" : "domain",
    mode: request.mode,
    state: request.state ?? "all",
    limit: request.limit ?? 25,
    period: request.mode === "history" ? { from, to } : null,
  };
}

export const advancedBacklinkProvider: AdvancedProviderPort = {
  capability: backlinkCapability,
  pricingVersion: DATAFORSEO_BACKLINK_PRICING_VERSION,
  async prepare(tx, scope, websiteId, raw) {
    await requireSeoAccess(tx, scope, SEO_MANAGE, "advanced");
    const request = backlinkRequest.parse(raw);
    const normalized = await resolvedBacklinkInput(
      tx,
      scope,
      websiteId,
      request,
    );
    return {
      normalized,
      estimateMicros: estimateDataForSeoBacklinks(normalized),
      execute: (credentials, researchId) =>
        executeDataForSeoBacklinks(normalized, credentials, researchId),
    };
  },
};

export async function listSeoBacklinkResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: z.output<typeof backlinkSavedQuery>,
) {
  const entitlements = await requireSeoAccess(tx, scope, SEO_READ, "advanced");
  await seoSite(tx, scope, websiteId);
  if (query.competitorId)
    await scopedCompetitor(tx, scope, websiteId, query.competitorId);
  const canManage = can(moduleScope(scope, "seo"), SEO_MANAGE);
  const days = researchEvidenceDays(entitlements);
  const cutoff = Date.now() - days * DAY_MS;
  const selectors = [
    ...(query.mode ? [{ path: ["mode"], equals: query.mode }] : []),
    ...(query.competitorId
      ? [{ path: ["competitorId"], equals: query.competitorId }]
      : []),
    ...(query.state && query.state !== "all"
      ? [{ path: ["state"], equals: query.state }]
      : []),
  ];
  const where = {
    ...seoTenant(scope),
    websiteId,
    provider: DATAFORSEO,
    capability: backlinkCapability,
    AND: selectors.map((data) => ({ input: data })),
  };
  const [results, total] = await Promise.all([
    tx.seoKeywordResearch.findMany({
      where,
      take: query.limit,
      skip: query.offset,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        status: true,
        capability: true,
        provider: true,
        result: true,
        input: true,
        observedAt: true,
        createdAt: true,
        finishedAt: true,
        estimatedCostMicros: true,
        actualCostMicros: true,
        errorCode: true,
      },
    }),
    tx.seoKeywordResearch.count({ where }),
  ]);
  return {
    items: results.map(
      ({ input, result, estimatedCostMicros, actualCostMicros, ...row }) => {
        const current =
          days > 0 && row.observedAt !== null && +row.observedAt >= cutoff;
        const parsed = current ? backlinkResult.safeParse(result) : null;
        const request =
          current ||
          row.finishedAt === null ||
          (days > 0 && +row.finishedAt >= cutoff)
            ? backlinkRequest.safeParse(input)
            : null;
        return {
          ...row,
          input: request?.success ? request.data : null,
          result: parsed?.success ? parsed.data : null,
          estimatedCostMicros: canManage ? estimatedCostMicros : null,
          actualCostMicros: canManage ? actualCostMicros : null,
        };
      },
    ),
    total,
  };
}
