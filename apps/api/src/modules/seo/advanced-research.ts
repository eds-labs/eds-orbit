import { backlinkResult } from "./advanced-backlink-contract.ts";
import { geoObservation } from "./advanced-geo-contract.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError, hash } from "../../shared.ts";
import { advancedBacklinkProvider } from "./advanced-backlink.ts";
import { advancedGeoProvider } from "./advanced-geo.ts";
import {
  advancedSeoCapabilities,
  advancedQuoteInput,
  type AdvancedProviderPort,
  type AdvancedPaidInput,
  type AdvancedQuoteInput,
  type AdvancedSeoCapability,
} from "./advanced-contract.ts";
import { requireSeoAccess } from "./gate.ts";
import { DAY_MS, seoSite, seoTenant } from "./intelligence-store.ts";
import { keywordConnection } from "./keyword-provider-settings.ts";
import {
  assertSeoProviderPrice,
  enqueuePaidResearch,
  type PaidResearchRow,
} from "./paid-research-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { DATAFORSEO } from "./provider/dataforseo.ts";
import { SeoKeywordProviderError } from "./provider/capabilities.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";

const providers: Record<AdvancedSeoCapability, AdvancedProviderPort> = {
  backlinkIntelligence: advancedBacklinkProvider,
  aiSearchVisibility: advancedGeoProvider,
};

async function advancedContext(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: AdvancedQuoteInput,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_MANAGE, "advanced");
  if (!researchEvidenceDays(entitlement))
    throw new DomainError("SEO_LICENSE_LIMIT", 409);
  const site = await seoSite(tx, scope, websiteId);
  const provider = providers[input.capability];
  const connection = await keywordConnection(tx, scope);
  await assertSeoProviderPrice(
    tx,
    scope,
    DATAFORSEO,
    connection.id,
    provider.pricingVersion,
  );
  let request;
  try {
    request = await provider.prepare(tx, scope, websiteId, input.input);
  } catch (error) {
    if (error instanceof SeoKeywordProviderError)
      throw new DomainError(error.code, 422);
    throw error;
  }
  if (
    !Number.isSafeInteger(request.estimateMicros) ||
    request.estimateMicros < 1 ||
    request.estimateMicros > 1_000_000
  )
    throw new DomainError("SEO_ADVANCED_INVALID_ESTIMATE", 409);
  const quoteBinding = hash([
    websiteId,
    site.url,
    DATAFORSEO,
    provider.pricingVersion,
    input.capability,
    request.normalized,
    request.estimateMicros,
    connection.id,
    connection.version,
  ]);
  return { provider, request, connection, quoteBinding };
}

export async function estimateAdvancedResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: AdvancedQuoteInput,
) {
  const { provider, request, quoteBinding } = await advancedContext(
    tx,
    scope,
    websiteId,
    input,
  );
  return {
    provider: DATAFORSEO,
    capability: input.capability,
    pricingVersion: provider.pricingVersion,
    estimatedCostMicros: request.estimateMicros,
    quoteBinding,
    review: request.normalized,
  };
}

export async function requestAdvancedResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: AdvancedPaidInput,
) {
  const { provider, request, connection, quoteBinding } = await advancedContext(
    tx,
    scope,
    websiteId,
    input,
  );
  if (
    input.quoteBinding !== quoteBinding ||
    input.approvedEstimateMicros !== request.estimateMicros
  )
    throw new DomainError("SEO_KEYWORD_ESTIMATE_CHANGED", 409);
  return enqueuePaidResearch(tx, scope, websiteId, {
    provider: DATAFORSEO,
    capability: input.capability,
    pricingVersion: provider.pricingVersion,
    requestHash: quoteBinding,
    estimatedCostMicros: request.estimateMicros,
    connectionId: connection.id,
    credentialVersion: connection.version,
    idempotencyKey: input.idempotencyKey,
    cacheTtlMs: DAY_MS,
    input: input.input as Prisma.InputJsonValue,
  });
}

export async function prepareAdvancedExecution(
  tx: DbTx,
  scope: Scope,
  row: PaidResearchRow,
) {
  const input = advancedQuoteInput.parse({
    capability: row.capability,
    input: row.input,
  });
  const { request, connection, quoteBinding } = await advancedContext(
    tx,
    scope,
    row.websiteId,
    input,
  );
  if (
    row.provider !== DATAFORSEO ||
    row.requestHash !== quoteBinding ||
    row.estimatedCostMicros !== request.estimateMicros
  )
    throw new DomainError("SEO_KEYWORD_ESTIMATE_CHANGED", 409);
  const current = await keywordConnection(tx, scope, true);
  if (
    !current.credentials ||
    current.id !== row.connectionId ||
    current.version !== row.credentialVersion ||
    current.id !== connection.id ||
    current.version !== connection.version
  )
    throw new DomainError("SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED", 409);
  const credentials = current.credentials;
  return () => request.execute(credentials, row.id);
}

type PublicResearchMeta = Pick<
  PaidResearchRow,
  | "id"
  | "capability"
  | "status"
  | "provider"
  | "pricingVersion"
  | "errorCode"
  | "observedAt"
  | "createdAt"
  | "finishedAt"
  | "estimatedCostMicros"
  | "actualCostMicros"
>;
const meta = {
  id: true,
  capability: true,
  status: true,
  provider: true,
  pricingVersion: true,
  errorCode: true,
  observedAt: true,
  createdAt: true,
  finishedAt: true,
  estimatedCostMicros: true,
  actualCostMicros: true,
} as const;
function viewResearch(row: PublicResearchMeta, includeCosts: boolean) {
  const { estimatedCostMicros, actualCostMicros, ...details } = row;
  return includeCosts
    ? { ...details, estimatedCostMicros, actualCostMicros }
    : details;
}
const researchFilter = (scope: Scope, websiteId: string) => ({
  ...seoTenant(scope),
  websiteId,
  capability: { in: [...advancedSeoCapabilities] },
});

export async function listAdvancedResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: { capability?: AdvancedSeoCapability; limit: number; offset: number },
  includeCosts: boolean,
) {
  await requireSeoAccess(
    tx,
    scope,
    includeCosts ? SEO_MANAGE : SEO_READ,
    "advanced",
  );
  await seoSite(tx, scope, websiteId);
  const where = {
    ...researchFilter(scope, websiteId),
    ...(query.capability ? { capability: query.capability } : {}),
  };
  const [rows, total] = await Promise.all([
    tx.seoKeywordResearch.findMany({
      where,
      select: meta,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit,
      skip: query.offset,
    }),
    tx.seoKeywordResearch.count({ where }),
  ]);
  return { items: rows.map((row) => viewResearch(row, includeCosts)), total };
}

export async function getAdvancedResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
  includeCosts: boolean,
) {
  const entitlement = await requireSeoAccess(
    tx,
    scope,
    includeCosts ? SEO_MANAGE : SEO_READ,
    "advanced",
  );
  await seoSite(tx, scope, websiteId);
  const row = await tx.seoKeywordResearch.findFirst({
    where: { ...researchFilter(scope, websiteId), id },
    select: { ...meta, result: true },
  });
  if (!row) throw new DomainError("SEO_ADVANCED_RESEARCH_NOT_FOUND", 404);
  const { result, ...details } = row;
  const days = researchEvidenceDays(entitlement);
  const retained =
    days > 0 && row.observedAt && +row.observedAt >= Date.now() - days * DAY_MS;
  const parsed =
    row.capability === "aiSearchVisibility"
      ? geoObservation.safeParse(result)
      : backlinkResult.safeParse(result);
  return {
    ...viewResearch(details, includeCosts),
    result:
      retained && row.status === "succeeded" && parsed.success
        ? parsed.data
        : null,
  };
}
