import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { type ClusterSuggestionApplication } from "./competitive-content-contract.ts";
import { requireSeoAccess } from "./gate.ts";
import { DAY_MS, seoSite, seoTenant } from "./intelligence-store.ts";
import { bulkPatchKeywords, keywordKey } from "./keyword-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";

const keywordLimit = 500;
const serpLimit = 240;
const compareHours = 72;
const mappings = z.array(z.object({ url: z.string().max(2048) })).max(20);
const serp = z.object({
  kind: z.literal("serp"),
  keyword: z.string().max(200),
  observedAt: z.iso.datetime({ offset: true }),
  results: z
    .array(
      z.object({
        url: z.string().max(2048).nullish(),
        organicPosition: z.number().int().positive().nullish(),
      }),
    )
    .max(500),
});
const context = z.object({
  country: z.string().max(8),
  language: z.string().max(24),
  engine: z.string().max(40),
  device: z.string().max(40),
  depth: z.number().int().positive(),
  location: z
    .union([z.string().max(256), z.number().int().positive()])
    .optional(),
});

type ClusterKeyword = {
  id: string;
  keyword: string;
  country: string;
  language: string;
  clusterId: string | null;
  intent: string | null;
  opportunityScore: number | null;
  landingPages: unknown;
};
type SimilaritySignal = {
  kind: "shared_terms" | "search_intent" | "landing_page" | "serp_overlap";
  score: number;
  details: string[];
};
type ComparableSerp = { key: string; observedAt: number; urls: Set<string> };
type SerpMatches = ReadonlyMap<string, ComparableSerp[]>;

const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
const stopWords = new Set(
  "a about als an and auf das de der die ein eine for für im in mit of the und von zu".split(
    " ",
  ),
);
export const keywordTopicWords = (value: string) =>
  new Set(
    (normalize(value).match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter(
      (term) => !stopWords.has(term),
    ),
  );
const marketKey = (
  item: Pick<ClusterKeyword, "country" | "language" | "keyword">,
) => JSON.stringify([item.country, item.language, keywordKey(item.keyword)]);
const overlap = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  [...left].filter((value) => right.has(value)).sort();

function comparableSerps(
  rows: { provider: string; result: unknown }[],
  now = Date.now(),
) {
  const values = new Map<string, ComparableSerp[]>();
  for (const row of rows) {
    const data = serp.safeParse(row.result);
    const market = context.safeParse(row.result);
    if (!data.success || !market.success) continue;
    const observedAt = Date.parse(data.data.observedAt);
    if (observedAt < now - 30 * DAY_MS || observedAt > now + 60_000) continue;
    const urls = new Set(
      data.data.results.flatMap(({ url, organicPosition }) => {
        const parsed = url && seoResultCanonical(url);
        return parsed && organicPosition && organicPosition <= 10
          ? [parsed]
          : [];
      }),
    );
    if (urls.size < 3) continue;
    const key = JSON.stringify([row.provider, market.data]);
    const qkey = marketKey({ ...market.data, keyword: data.data.keyword });
    const observed = values.get(qkey) ?? [];
    if (!observed.some((item) => item.key === key)) {
      observed.push({ key, observedAt, urls });
      values.set(qkey, observed);
    }
  }
  return values;
}

function seoResultCanonical(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return null;
  return url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, "");
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function signals(
  left: { row: ClusterKeyword; words: Set<string>; urls: Set<string> },
  right: { row: ClusterKeyword; words: Set<string>; urls: Set<string> },
  evidence: SerpMatches,
): SimilaritySignal[] {
  const terms = overlap(left.words, right.words);
  const related: SimilaritySignal[] = [];
  if (terms.length)
    related.push({
      kind: "shared_terms",
      score: round(
        terms.length / (left.words.size + right.words.size - terms.length),
      ),
      details: terms.slice(0, 8),
    });
  if (left.row.intent && left.row.intent === right.row.intent)
    related.push({
      kind: "search_intent",
      score: 1,
      details: [left.row.intent],
    });
  const sharedPages = overlap(left.urls, right.urls);
  if (sharedPages.length)
    related.push({
      kind: "landing_page",
      score: 1,
      details: sharedPages.slice(0, 3),
    });
  const observedLeft = evidence.get(marketKey(left.row)) ?? [];
  const observedRight = evidence.get(marketKey(right.row)) ?? [];
  let sharedResults = 0;
  let rankingScore = 0;
  for (const match of observedLeft) {
    const pair = observedRight.find(
      (other) =>
        match.key === other.key &&
        Math.abs(match.observedAt - other.observedAt) <=
          compareHours * 3_600_000,
    );
    if (!pair) continue;
    const shared = overlap(match.urls, pair.urls).length;
    const score = shared / (match.urls.size + pair.urls.size - shared);
    if (score > rankingScore) {
      rankingScore = score;
      sharedResults = shared;
    }
  }
  if (sharedResults)
    related.push({
      kind: "serp_overlap",
      score: round(rankingScore),
      details: [String(sharedResults)],
    });
  return related;
}

function scoreOf(relationships: SimilaritySignal[]) {
  const scores = new Map(
    relationships.map((signal) => [signal.kind, signal.score]),
  );
  return round(
    Math.max(
      (scores.get("shared_terms") ?? 0) * 0.9 +
        (scores.get("search_intent") ?? 0) * 0.1,
      (scores.get("serp_overlap") ?? 0) * 0.95 +
        (scores.get("search_intent") ?? 0) * 0.05,
      (scores.get("landing_page") ?? 0) * 0.8,
    ),
  );
}

/** Bounded, deterministic suggestions. No model or provider is called on this read. */
export function inferClusterSuggestions(
  keywords: readonly ClusterKeyword[],
  websiteUrl: string,
  serpEvidence: { provider: string; result: unknown }[] = [],
  now = Date.now(),
) {
  const grouped = new Map<string, ClusterKeyword[]>();
  for (const row of keywords) {
    const key = JSON.stringify([row.country, row.language]);
    const members = grouped.get(key) ?? [];
    members.push(row);
    grouped.set(key, members);
  }
  const bySignature = new Map<string, ReturnType<typeof suggestionView>>();
  const observedSerps = comparableSerps(serpEvidence, now);
  for (const members of grouped.values()) {
    const prepared = members.map((row) => ({
      row,
      words: keywordTopicWords(row.keyword),
      urls: new Set(
        (mappings.safeParse(row.landingPages).data ?? []).flatMap(({ url }) => {
          const page = seoPageUrl(url, websiteUrl);
          return page ? [page] : [];
        }),
      ),
    }));
    for (const seed of prepared) {
      const matching = prepared
        .flatMap((candidate) => {
          if (
            seed === candidate ||
            (candidate.row.clusterId &&
              seed.row.clusterId &&
              candidate.row.clusterId !== seed.row.clusterId)
          )
            return [];
          const related = signals(seed, candidate, observedSerps);
          const score = scoreOf(related);
          return score >= 0.43 ? [{ ...candidate, related, score }] : [];
        })
        .sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id))
        .slice(0, 7);
      if (!matching.length) continue;
      const selection = [seed, ...matching];
      if (!selection.some(({ row }) => !row.clusterId)) continue;
      const view = suggestionView(
        selection,
        matching.map(({ score, related }) => ({ score, related })),
      );
      const previous = bySignature.get(view.id);
      if (!previous || previous.score < view.score)
        bySignature.set(view.id, view);
    }
  }
  return [...bySignature.values()].sort(
    (a, b) => b.score - a.score || a.id.localeCompare(b.id),
  );
}

function suggestionView(
  rows: { row: ClusterKeyword; urls: ReadonlySet<string> }[],
  matches: { score: number; related: SimilaritySignal[] }[],
) {
  const best = matches[0]!;
  const keywords = rows.map(({ row }) => ({
    id: row.id,
    keyword: row.keyword,
    country: row.country,
    language: row.language,
    clusterId: row.clusterId,
    intent: row.intent,
  }));
  const mappedUrls = [...new Set(rows.flatMap(({ urls }) => [...urls]))].sort();
  const clusters = [
    ...new Set(
      keywords.flatMap(({ clusterId }) => (clusterId ? [clusterId] : [])),
    ),
  ];
  const scores = rows.flatMap(({ row }) =>
    row.opportunityScore === null ? [] : [row.opportunityScore],
  );
  return {
    id: hash(
      [...keywords]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(({ id, clusterId }) => [id, clusterId]),
    ),
    method: "local_signals_v1" as const,
    keywordIds: keywords
      .filter(({ clusterId }) => !clusterId)
      .map(({ id }) => id),
    keywords,
    suggestedClusterId: clusters.length === 1 ? clusters[0]! : null,
    score: best.score,
    signals: best.related,
    potential: {
      observedKeywords: scores.length,
      averageScore: scores.length
        ? round(scores.reduce((sum, score) => sum + score, 0) / scores.length)
        : null,
    },
    mappedUrls: mappedUrls.slice(0, 30),
    missingLandingPage: mappedUrls.length === 0,
    topicOverlap: clusters.length > 1,
  };
}

async function currentSuggestions(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  websiteUrl: string,
) {
  const where = { ...seoTenant(scope), websiteId };
  const [keywords, savedSerps] = await Promise.all([
    tx.seoKeyword.findMany({
      where: {
        ...where,
        status: "active",
        stage: { in: ["selected", "tracked"] },
      },
      select: {
        id: true,
        keyword: true,
        country: true,
        language: true,
        intent: true,
        landingPages: true,
        clusterId: true,
        opportunityScore: true,
      },
      orderBy: [
        { opportunityScore: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
      take: keywordLimit,
    }),
    tx.seoKeywordResearch.findMany({
      where: {
        ...where,
        status: "succeeded",
        capability: { in: ["serpAnalysis", "rankTracking"] },
        observedAt: { gte: new Date(Date.now() - 30 * DAY_MS) },
      },
      orderBy: [{ observedAt: "desc" }, { id: "desc" }],
      select: { provider: true, result: true },
      take: serpLimit,
    }),
  ]);
  return {
    items: inferClusterSuggestions(keywords, websiteUrl, savedSerps),
    coverage: {
      consideredKeywords: keywords.length,
      consideredSerps: savedSerps.length,
      partial:
        keywords.length >= keywordLimit || savedSerps.length >= serpLimit,
    },
  };
}

export async function listClusterSuggestions(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: { offset: number; limit: number },
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const { items, coverage } = await currentSuggestions(
    tx,
    scope,
    websiteId,
    site.url,
  );
  return {
    items: items.slice(query.offset, query.offset + query.limit),
    total: items.length,
    coverage,
  };
}

export async function applyClusterSuggestion(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: ClusterSuggestionApplication,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const where = { ...seoTenant(scope), websiteId };
  const ids = [...new Set(input.keywordIds)];
  const cluster = await tx.seoKeywordCluster.findFirst({
    where: { ...where, id: input.clusterId },
    select: { id: true },
  });
  if (!cluster) throw new DomainError("SEO_CLUSTER_NOT_FOUND", 404);
  const selected = await tx.seoKeyword.findMany({
    where: {
      ...where,
      id: { in: ids },
      status: "active",
      stage: { in: ["selected", "tracked"] },
    },
    select: { id: true, clusterId: true },
  });
  if (selected.length !== ids.length)
    throw new DomainError("SEO_CLUSTER_SUGGESTION_STALE", 409);
  if (selected.every((item) => item.clusterId === input.clusterId))
    return { clusterId: input.clusterId, updated: 0 };
  const content = await currentSuggestions(tx, scope, websiteId, site.url);
  const proposal = content.items.find(({ id }) => id === input.suggestionId);
  if (
    !proposal ||
    !ids.every((id) => proposal.keywordIds.includes(id)) ||
    selected.some(({ clusterId }) => clusterId !== null)
  )
    throw new DomainError("SEO_CLUSTER_SUGGESTION_STALE", 409);
  await bulkPatchKeywords(tx, scope, websiteId, {
    ids,
    patch: { clusterId: input.clusterId },
  });
  await audit(tx, scope, "seo.cluster_suggestion_applied", websiteId, {
    suggestionId: input.suggestionId,
    clusterId: input.clusterId,
    numberOfKeywords: ids.length,
  });
  return { clusterId: input.clusterId, updated: ids.length };
}

/** Approved AI grouping can select new semantic combinations. Manual assignments stay authoritative. */
export async function applyAgentClusterProposal(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: { clusterId: string; keywordIds: string[] },
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  await seoSite(tx, scope, websiteId);
  const where = { ...seoTenant(scope), websiteId };
  const ids = [...new Set(input.keywordIds)];
  if (ids.length < 2)
    throw new DomainError("SEO_CLUSTER_SUGGESTION_STALE", 409);
  const rows = await tx.seoKeyword.findMany({
    where: {
      ...where,
      id: { in: ids },
      status: "active",
      stage: { in: ["selected", "tracked"] },
    },
    select: { id: true, country: true, language: true, clusterId: true },
  });
  const markets = new Set(
    rows.map(({ country, language }) => country + ":" + language),
  );
  if (
    rows.length !== ids.length ||
    markets.size !== 1 ||
    rows.some(
      ({ clusterId }) => clusterId !== null && clusterId !== input.clusterId,
    )
  )
    throw new DomainError("SEO_CLUSTER_SUGGESTION_STALE", 409);
  const unassigned = rows
    .filter(({ clusterId }) => clusterId === null)
    .map(({ id }) => id);
  if (!unassigned.length) return { clusterId: input.clusterId, updated: 0 };
  await bulkPatchKeywords(tx, scope, websiteId, {
    ids: unassigned,
    patch: { clusterId: input.clusterId },
  });
  await audit(tx, scope, "seo.agent_cluster_proposal_applied", websiteId, {
    clusterId: input.clusterId,
    numberOfKeywords: unassigned.length,
  });
  return { clusterId: input.clusterId, updated: unassigned.length };
}
