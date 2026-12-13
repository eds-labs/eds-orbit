import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { collectContentInventory } from "./competitive-content-inventory.ts";
import { seoTenant } from "./intelligence-store.ts";
import { keywordKey } from "./keyword-store.ts";
import type { KeywordVisibilityProof } from "./keyword-visibility.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import {
  briefLocale,
  type BriefDocument,
} from "./strategy-content-contract.ts";
import { briefIdentity } from "./strategy-content-store.ts";

const candidateLimit = 200;
const rank = { high: 3, medium: 2, low: 1 };
const locality = (input: string) =>
  input.replace(
    /-([a-z]{2})$/i,
    (_, region: string) => `-${region.toUpperCase()}`,
  );
export const gapKind = (
  intent: string | null,
  phrase: string,
): "blog" | "landing_page" =>
  intent === "commercial" ||
  intent === "transactional" ||
  intent === "navigational" ||
  /\b(preis|preise|kosten|kaufen|price|pricing|buy)\b/i.test(phrase)
    ? "landing_page"
    : "blog";
const question = (phrase: string) =>
  /[?？]$/.test(phrase) ||
  /^(who|what|when|where|why|how|wer|was|wann|wo|warum|wie)\b/i.test(phrase);

export async function listContentOpportunities(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: { query?: string; offset: number; limit: number },
  proof?: KeywordVisibilityProof | null,
  options: { includeCms?: boolean } = {},
) {
  const inventory = await collectContentInventory(
    tx,
    scope,
    websiteId,
    proof,
    options,
  );
  const { site, items: pages, rankObservations } = inventory;
  const where = { ...seoTenant(scope), websiteId };
  const [keywords, briefs, competitors] = await Promise.all([
    tx.seoKeyword.findMany({
      where: {
        ...where,
        status: "active",
        stage: { in: ["selected", "tracked"] },
      },
      orderBy: [
        { businessRelevance: { sort: "desc", nulls: "last" } },
        { updatedAt: "desc" },
      ],
      take: candidateLimit,
      select: {
        id: true,
        keyword: true,
        language: true,
        country: true,
        clusterId: true,
        cluster: { select: { name: true } },
        landingPages: true,
        intent: true,
        businessRelevance: true,
        priority: true,
        opportunityScore: true,
      },
    }),
    tx.seoContentBrief.findMany({
      where,
      select: { id: true, identityKey: true },
      take: 500,
    }),
    tx.seoCompetitor.findMany({
      where: { ...where, status: "active" },
      select: { domain: true, language: true, country: true },
      take: 200,
    }),
  ]);
  const identities = new Map(briefs.map((row) => [row.identityKey, row.id]));
  const byPage = new Map(pages.map((page) => [page.url, page]));
  const suggested = new Map<
    string,
    {
      id: string;
      topic: string;
      kind: BriefDocument["kind"];
      locale: string;
      intent: string | null;
      primaryKeyword: string;
      secondaryKeywords: string[];
      clusterId: string | null;
      targetUrl: string | null;
      priority: "high" | "medium" | "low";
      reason: "unmapped_keyword" | "existing_page";
      sources: BriefDocument["sources"];
      competitorInsights: string[];
      questions: string[];
      internalLinks: BriefDocument["internalLinks"];
      duplicateBriefId: string | null;
    }
  >();
  for (const keyword of keywords) {
    const locale = locality(keyword.language);
    if (!briefLocale.safeParse(locale).success) continue;
    const mappings = Array.isArray(keyword.landingPages)
      ? keyword.landingPages
      : [];
    const targetUrl =
      mappings.flatMap((mapping) => {
        if (
          !mapping ||
          typeof mapping !== "object" ||
          !("url" in mapping) ||
          typeof mapping.url !== "string"
        )
          return [];
        if ("role" in mapping && mapping.role !== "primary") return [];
        const url = seoPageUrl(mapping.url, site.url);
        return url ? [url] : [];
      })[0] ??
      pages.find((page) =>
        page.keywords.some(
          ({ id, role }) => id === keyword.id && role === "primary",
        ),
      )?.url ??
      null;
    const kind = targetUrl
      ? "refresh"
      : gapKind(keyword.intent, keyword.keyword);
    const topic = targetUrl
      ? byPage.get(targetUrl)?.title?.trim().slice(0, 200) || keyword.keyword
      : keyword.keyword;
    const peers = keyword.clusterId
      ? keywords.filter(
          (peer) =>
            peer.language === keyword.language &&
            peer.country === keyword.country &&
            peer.clusterId === keyword.clusterId &&
            peer.id !== keyword.id,
        )
      : [];
    const candidateLinks = pages
      .filter(
        (page) =>
          page.url !== targetUrl &&
          page.keywords.some(
            (mapped) =>
              mapped.clusterId &&
              mapped.clusterId === keyword.clusterId &&
              mapped.language === keyword.language,
          ),
      )
      .slice(0, 10);
    const marketCompetitors = new Set(
      competitors
        .filter(
          (item) =>
            item.country === keyword.country &&
            item.language === keyword.language,
        )
        .map((item) => item.domain),
    );
    const observation = rankObservations.find(
      (item) =>
        keywordKey(item.keyword) === keywordKey(keyword.keyword) &&
        item.context.country === keyword.country &&
        item.context.language === keyword.language,
    );
    const competitorRankings =
      observation?.rankings
        .filter(({ domain }) => marketCompetitors.has(domain))
        .slice(0, 5) ?? [];
    const identity = briefIdentity({
      locale,
      primaryKeyword: keyword.keyword,
      kind,
      ...(targetUrl ? { targetUrl } : {}),
    });
    if (suggested.has(identity)) continue;
    const relevance = keyword.priority ?? keyword.businessRelevance ?? 0;
    suggested.set(identity, {
      id: identity,
      topic,
      locale,
      kind,
      intent: keyword.intent,
      targetUrl,
      primaryKeyword: keyword.keyword,
      secondaryKeywords: [
        ...new Set(peers.map(({ keyword }) => keyword)),
      ].slice(0, 10),
      clusterId: keyword.clusterId,
      priority: relevance >= 4 ? "high" : relevance >= 2 ? "medium" : "low",
      reason: targetUrl ? "existing_page" : "unmapped_keyword",
      sources: [
        { label: "Orbit SEO keyword", reference: keyword.id },
        ...(keyword.cluster
          ? [{ label: keyword.cluster.name, reference: keyword.clusterId! }]
          : []),
        ...(targetUrl
          ? [{ label: "Mapped landing page", url: targetUrl }]
          : []),
        ...competitorRankings.map(({ domain, url }) => ({
          label: domain,
          ...(url ? { url } : {}),
          reference: observation!.id,
        })),
      ],
      competitorInsights: competitorRankings.map(
        ({ domain, position }) =>
          `${domain} · #${position} · ${observation!.observedAt.toISOString().slice(0, 10)} · ${keyword.country}/${keyword.language}`,
      ),
      questions: [keyword.keyword, ...peers.map(({ keyword }) => keyword)]
        .filter(question)
        .slice(0, 10),
      internalLinks: candidateLinks.map(({ title, url }) => ({
        label: title?.trim().slice(0, 160) || new URL(url).pathname,
        url,
      })),
      duplicateBriefId: identities.get(identity) ?? null,
    });
  }
  const term = query.query && keywordKey(query.query);
  const ordered = [...suggested.values()]
    .filter(
      (item) =>
        !term ||
        [item.topic, item.primaryKeyword].some((value) =>
          keywordKey(value).includes(term),
        ),
    )
    .sort(
      (a, b) =>
        rank[b.priority] - rank[a.priority] || a.topic.localeCompare(b.topic),
    );
  return {
    items: ordered.slice(query.offset, query.offset + query.limit),
    total: ordered.length,
    coverage: {
      ...inventory.coverage,
      keywords: keywords.length,
      trackedCompetition: rankObservations.length,
      partial:
        inventory.coverage.partial ||
        keywords.length === candidateLimit ||
        briefs.length === 500 ||
        competitors.length === 200,
    },
  };
}
