import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { seoCmsSites, seoPublishedContent } from "../cms/contract.ts";
import { seoPageUrl } from "./recommendation-rules.ts";

export async function matchingSeoCmsSite(
  tx: DbTx,
  scope: Scope,
  websiteUrl: string,
  configuredId?: string | null,
) {
  const origin = URL.parse(websiteUrl)?.origin;
  if (!origin) return null;
  const sites = await seoCmsSites(tx, scope, configuredId ?? undefined);
  if (!configuredId && sites.length > 100) return null;
  const matches = sites.filter(
    (site) => URL.parse(site.baseUrl)?.origin === origin,
  );
  return matches.length === 1 ? matches[0] : null;
}

export async function readSeoContentFacts(
  tx: DbTx,
  scope: Scope,
  websiteUrl: string,
  options: { cmsSiteId?: string | null; entryId?: string; limit?: number } = {},
) {
  const site = await matchingSeoCmsSite(
    tx,
    scope,
    websiteUrl,
    options.cmsSiteId,
  );
  if (!site) return [];
  const entries = await seoPublishedContent(tx, scope, site.id, {
    entryId: options.entryId,
    limit: options.limit ?? 100,
  });
  return entries.filter((entry) => seoPageUrl(entry.url, websiteUrl));
}

export async function canReadSeoCmsRecommendation(
  tx: DbTx,
  scope: Scope,
  websiteUrl: string,
  cmsSiteId: string | null,
  recommendation: { source: string; evidence: unknown },
) {
  if (
    recommendation.source !== "cms" &&
    recommendation.source !== "search_console_and_cms"
  )
    return true;
  const site = await matchingSeoCmsSite(tx, scope, websiteUrl, cmsSiteId);
  const evidence = recommendation.evidence;
  return Boolean(
    site &&
    evidence &&
    typeof evidence === "object" &&
    "siteId" in evidence &&
    evidence.siteId === site.id,
  );
}
