import { createHmac } from "node:crypto";
import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inferClusterSuggestions,
  keywordTopicWords,
} from "./competitive-content-clusters.ts";
import { seoSite, seoTenant } from "./intelligence-store.ts";
import {
  keywordEntry,
  keywordIntent,
  keywordResearchInput,
} from "./keyword-contract.ts";
import { keywordOpportunity } from "./keyword-opportunity.ts";
import { getKeywordResearchBatch } from "./keyword-research.ts";
import { keywordKey } from "./keyword-store.ts";
import type { SeoKeywordObservation } from "./provider/index.ts";

export { maxAnalyzedResearchRuns } from "./keyword-research.ts";
const maxObservationsPerRun = 100;
const maxStrategyAnchors = 500;
const maxThemeCandidates = 500;
const candidateIdentity = keywordEntry.pick({
  keyword: true,
  country: true,
  language: true,
});
const nullableMeasurement = z
  .number()
  .nonnegative()
  .nullish()
  .catch(null)
  .transform((value) => value ?? null);
const storedObservation = z.object({
  keyword: candidateIdentity.shape.keyword,
  searchVolume: nullableMeasurement,
  cpcUsd: nullableMeasurement,
  adsCompetition: z
    .number()
    .min(0)
    .max(1)
    .nullish()
    .catch(null)
    .transform((value) => value ?? null),
  organicDifficulty: z
    .number()
    .min(0)
    .max(100)
    .nullish()
    .catch(null)
    .transform((value) => value ?? null),
  intent: keywordIntent
    .nullish()
    .catch(null)
    .transform((value) => value ?? null),
  sourceUpdatedAt: z.iso
    .date()
    .nullish()
    .catch(null)
    .transform((value) => value ?? null),
  monthlySearchVolumes: z
    .array(
      z.object({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        searchVolume: z.number().nonnegative(),
      }),
    )
    .max(60)
    .nullish()
    .catch([])
    .transform((value) => value ?? []),
});

export type StoredResearchCandidate = {
  candidateId: string;
  researchId: string;
  country: string;
  language: string;
  observedAt: Date;
  provider: string;
  capability: string;
  observation: SeoKeywordObservation;
};

export type ResearchAnalysisRun = {
  researchId: string;
  provider: string;
  capability: string;
  status: string;
  observedAt: Date | null;
  hasRetainedResults: boolean;
};

function candidateBinding(
  key: Buffer,
  scope: Scope,
  websiteId: string,
  candidate: Omit<StoredResearchCandidate, "candidateId">,
) {
  const { observation } = candidate;
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.projectId,
        websiteId,
        candidate.researchId,
        candidate.country,
        candidate.language,
        candidate.provider,
        candidate.capability,
        candidate.observedAt.toISOString(),
        observation.keyword,
        observation.searchVolume,
        observation.organicDifficulty,
        observation.cpcUsd,
        observation.adsCompetition,
        observation.intent,
        observation.sourceUpdatedAt,
        observation.monthlySearchVolumes.map(({ month, searchVolume }) => [
          month,
          searchVolume,
        ]),
      ]),
    )
    .digest("hex");
}

/** Authorized reads of bounded, retained observations. Full rows stay internal. */
export async function loadResearchCandidates(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  researchIds: readonly string[],
) {
  const storedRuns = await getKeywordResearchBatch(
    tx,
    scope,
    websiteId,
    researchIds,
  );
  const key = createHmac("sha256", loadConfig().AUTH_SECRET)
    .update("orbit-seo-research-candidate-v1")
    .digest();
  const candidates: StoredResearchCandidate[] = [];
  const runs: ResearchAnalysisRun[] = [];
  for (const run of storedRuns) {
    const start = candidates.length;
    if (run.observedAt) {
      const market = candidateIdentity.omit({ keyword: true }).safeParse({
        country: run.country,
        language: run.language,
      });
      for (const item of run.items.slice(0, maxObservationsPerRun)) {
        const observation = storedObservation.safeParse(item);
        if (!market.success || !observation.success) continue;
        const candidate = {
          researchId: run.id,
          ...market.data,
          observedAt: run.observedAt,
          provider: run.provider,
          capability: run.capability,
          observation: observation.data,
        };
        candidates.push({
          ...candidate,
          candidateId: candidateBinding(key, scope, websiteId, candidate),
        });
      }
    }
    runs.push({
      researchId: run.id,
      provider: run.provider,
      capability: run.capability,
      status: run.status,
      observedAt: run.observedAt,
      hasRetainedResults: candidates.length > start,
    });
  }
  return { candidates, runs };
}

const marketKey = (
  row: Pick<StoredResearchCandidate, "country" | "language">,
) => JSON.stringify([row.country, row.language]);

const strategyKey = (
  row: Pick<StoredResearchCandidate, "country" | "language">,
  keyword: string,
) => JSON.stringify([row.country, row.language, keywordKey(keyword)]);

type TopicWords = ReturnType<typeof keywordTopicWords>;

function affinity(left: TopicWords, right: TopicWords) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const term of left) if (right.has(term)) shared++;
  return shared / Math.max(left.size, right.size);
}

function strongestMatch(words: TopicWords, references: readonly TopicWords[]) {
  return references.reduce(
    (best, reference) => Math.max(best, affinity(words, reference)),
    0,
  );
}

type TopicReference = { id: string; words: TopicWords };

function bestCluster(words: TopicWords, references: readonly TopicReference[]) {
  let best: { id: string; match: number } | null = null;
  for (const reference of references) {
    const match = affinity(words, reference.words);
    if (
      match >= 0.5 &&
      (!best ||
        match > best.match ||
        (match === best.match && reference.id < best.id))
    ) {
      best = { id: reference.id, match };
    }
  }
  return best?.id ?? null;
}

function relevance(
  manual: number | null,
  match: number,
  hasContext: boolean,
): { value: number | null; label: "high" | "medium" | "low" | "unknown" } {
  const value =
    manual ??
    (match === 1
      ? 5
      : match >= 0.65
        ? 4
        : match >= 0.34
          ? 3
          : match
            ? 2
            : hasContext
              ? 1
              : null);
  return {
    value,
    label:
      value === null
        ? "unknown"
        : value >= 4
          ? "high"
          : value === 3
            ? "medium"
            : "low",
  };
}

function intentGroup(
  intent: string | null,
): "commercial" | "informational" | "navigational" | null {
  switch (intent) {
    case "commercial":
    case "transactional":
      return "commercial";
    case "informational":
    case "navigational":
      return intent;
    default:
      return null;
  }
}

function duplicateGroups(candidates: readonly StoredResearchCandidate[]) {
  const groups = new Map<string, StoredResearchCandidate[]>();
  // The chosen observation should survive argument order changes.
  for (const row of [...candidates].sort(
    (left, right) =>
      +right.observedAt - +left.observedAt ||
      left.candidateId.localeCompare(right.candidateId),
  )) {
    const key = strategyKey(row, row.observation.keyword);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export const researchAnalysisReasons = [
  "focus_match",
  "research_seed_match",
  "strategy_match",
  "manual_relevance",
  "existing_cluster_match",
  "shared_topic",
  "commercial_evidence",
  "paid_pressure",
  "growing_demand",
  "existing_keyword",
  "duplicate_observation",
  "weak_business_fit",
  "limited_measurements",
] as const;
type ResearchAnalysisReason = (typeof researchAnalysisReasons)[number];

export const monthlySearchVolumeBands = [
  "under_100",
  "100_to_999",
  "1000_to_9999",
  "10000_or_more",
] as const;
export const keywordDifficultyBands = ["low", "moderate", "high"] as const;
export const researchKeywordSources = [
  "strategy",
  "research_seed",
  "provider",
] as const;

function monthlySearchVolumeBand(value: number | null) {
  if (value === null) return null;
  if (value < 100) return "under_100";
  if (value < 1_000) return "100_to_999";
  return value < 10_000 ? "1000_to_9999" : "10000_or_more";
}

function keywordDifficultyBand(value: number | null) {
  if (value === null) return null;
  if (value < 30) return "low";
  return value < 60 ? "moderate" : "high";
}

export type DerivedResearchCandidate = {
  candidateId: string;
  researchId: string;
  country: string;
  language: string;
  observedAt: Date;
  provider: string;
  capability: string;
  keyword: string | null;
  keywordSource: (typeof researchKeywordSources)[number] | null;
  monthlySearchVolumeBand: (typeof monthlySearchVolumeBands)[number] | null;
  keywordDifficultyBand: (typeof keywordDifficultyBands)[number] | null;
  opportunityScore: number | null;
  trend: "growing" | "declining" | "stable" | null;
  intentGroup: "commercial" | "informational" | "navigational" | null;
  businessRelevance: "high" | "medium" | "low" | "unknown";
  duplicateCount: number;
  alreadySaved: boolean;
  recommended: boolean;
  suggestedCluster: { id: string; name: string } | null;
  theme: string | null;
  reasons: ResearchAnalysisReason[];
};

/** Server-side analysis. Provider labels require an explicit set of granted run IDs. */
export async function analyzeKeywordResearch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  researchIds: readonly string[],
  focusTerms: readonly string[] = [],
  providerKeywordTextRunIds?: ReadonlySet<string>,
) {
  const { candidates: retained, runs } = await loadResearchCandidates(
    tx,
    scope,
    websiteId,
    researchIds,
  );
  const groups = duplicateGroups(retained);
  const candidates = [...groups.values()].map(([first]) => first!);
  const identity = { ...seoTenant(scope), websiteId };
  if (!candidates.length)
    return { runs, candidates: [] as DerivedResearchCandidate[] };

  const markets = new Map<
    string,
    { country: string; language: string; normalized: string[] }
  >();
  for (const candidate of candidates) {
    const key = marketKey(candidate);
    const term = keywordKey(candidate.observation.keyword);
    const market = markets.get(key);
    if (market) market.normalized.push(term);
    else
      markets.set(key, {
        country: candidate.country,
        language: candidate.language,
        normalized: [term],
      });
  }
  const [site, clusterRecords, matches, strategy, inputs] = await Promise.all([
    seoSite(tx, scope, websiteId),
    tx.seoKeywordCluster.findMany({
      where: identity,
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    }),
    tx.seoKeyword.findMany({
      where: {
        ...identity,
        OR: [...markets.values()].map(({ normalized, ...market }) => ({
          ...market,
          normalized: { in: normalized },
        })),
      },
      select: {
        keyword: true,
        normalized: true,
        country: true,
        language: true,
        clusterId: true,
        intent: true,
        businessRelevance: true,
        priority: true,
      },
    }),
    tx.seoKeyword.findMany({
      where: {
        ...identity,
        stage: { in: ["selected", "tracked"] },
        status: "active",
        OR: [...markets.values()].map(({ country, language }) => ({
          country,
          language,
        })),
      },
      select: {
        normalized: true,
        country: true,
        language: true,
        clusterId: true,
      },
      orderBy: [
        { businessRelevance: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
      take: maxStrategyAnchors,
    }),
    tx.seoKeywordResearch.findMany({
      where: {
        ...identity,
        id: {
          in: runs
            .filter((run) => run.hasRetainedResults)
            .map((run) => run.researchId),
        },
      },
      select: { id: true, input: true },
    }),
  ]);

  const saved = new Map(
    matches.map((row) => [strategyKey(row, row.normalized), row]),
  );
  const clusters = new Map(clusterRecords.map((row) => [row.id, row]));
  const manualTopics = clusterRecords.map((row) => ({
    ...row,
    words: keywordTopicWords(row.name),
  }));
  const strategyAnchors = new Map<
    string,
    { words: TopicWords; clusterId: string | null }[]
  >();
  for (const row of strategy) {
    const key = marketKey(row);
    const anchors = strategyAnchors.get(key) ?? [];
    anchors.push({
      words: keywordTopicWords(row.normalized),
      clusterId: row.clusterId,
    });
    strategyAnchors.set(key, anchors);
  }
  const strategyWords = new Map<string, TopicWords[]>();
  const topicReferences = new Map<string, TopicReference[]>();
  for (const [market, anchors] of strategyAnchors) {
    strategyWords.set(
      market,
      anchors.map(({ words }) => words),
    );
    topicReferences.set(market, [
      ...manualTopics,
      ...anchors.flatMap(({ words, clusterId }) =>
        clusterId ? [{ id: clusterId, words }] : [],
      ),
    ]);
  }
  const seeds = new Map<string, { text: string; words: TopicWords }[]>();
  for (const { id, input } of inputs) {
    const source = keywordResearchInput.shape.source.safeParse(
      input && typeof input === "object" && "source" in input
        ? input.source
        : null,
    );
    if (source.success && source.data.type === "keywords")
      seeds.set(
        id,
        source.data.keywords.map((text) => ({
          text,
          words: keywordTopicWords(text),
        })),
      );
  }
  const focus = focusTerms
    .map(keywordTopicWords)
    .filter((words) => words.size > 0);
  const themes = new Map<string, string>();
  for (const suggestion of inferClusterSuggestions(
    candidates.slice(0, maxThemeCandidates).map((row) => ({
      id: row.candidateId,
      keyword: row.observation.keyword,
      country: row.country,
      language: row.language,
      clusterId:
        saved.get(strategyKey(row, row.observation.keyword))?.clusterId ?? null,
      intent: row.observation.intent,
      opportunityScore: null,
      landingPages: [],
    })),
    site.url,
  )) {
    const members = suggestion.keywordIds.filter((id) => !themes.has(id));
    if (members.length > 1)
      for (const id of members) themes.set(id, suggestion.id);
  }

  return {
    runs,
    candidates: candidates.map((row): DerivedResearchCandidate => {
      const term = row.observation;
      const key = strategyKey(row, term.keyword);
      const existing = saved.get(key);
      const words = keywordTopicWords(term.keyword);
      const market = marketKey(row);
      const marketAnchors = strategyWords.get(market) ?? [];
      const keywordSeeds = (groups.get(key) ?? []).flatMap(
        (original) => seeds.get(original.researchId) ?? [],
      );
      const focusMatch = strongestMatch(words, focus);
      const seedMatch = strongestMatch(
        words,
        keywordSeeds.map((seed) => seed.words),
      );
      // Copy an Orbit-owned label rather than using the observation as the display source.
      const matchingSeed = keywordSeeds.find(
        (seed) => keywordKey(seed.text) === keywordKey(term.keyword),
      );
      const strategyMatch = strongestMatch(words, marketAnchors);
      const business = relevance(
        existing?.businessRelevance ?? null,
        Math.max(focusMatch, seedMatch, strategyMatch),
        focus.length + keywordSeeds.length + marketAnchors.length > 0,
      );
      const intent = existing?.intent ?? term.intent;
      const intentClass = intentGroup(intent);
      const opportunity = keywordOpportunity(
        {
          intent,
          businessRelevance: business.value,
          priority: existing?.priority ?? null,
        },
        term,
      );
      const hasMeasurement =
        term.searchVolume != null ||
        term.organicDifficulty != null ||
        term.intent != null ||
        opportunity.trend.direction != null;
      const clusterMatch = existing
        ? existing.clusterId
        : bestCluster(words, topicReferences.get(market) ?? manualTopics);
      // Present a possible existing topic. A saved manual assignment is authoritative.
      const suggestedCluster = clusterMatch
        ? (clusters.get(clusterMatch) ?? null)
        : null;
      const theme = themes.get(row.candidateId) ?? null;
      const duplicateCount = (groups.get(key)?.length ?? 1) - 1;
      const reasons: ResearchAnalysisReason[] = [];
      if (focusMatch >= 0.34) reasons.push("focus_match");
      if (seedMatch >= 0.34) reasons.push("research_seed_match");
      if (strategyMatch >= 0.34) reasons.push("strategy_match");
      if (existing?.businessRelevance != null) reasons.push("manual_relevance");
      if (suggestedCluster) reasons.push("existing_cluster_match");
      if (theme) reasons.push("shared_topic");
      if (
        intentClass === "commercial" &&
        (term.cpcUsd ?? 0) > 0 &&
        (term.adsCompetition ?? 0) > 0
      )
        reasons.push("commercial_evidence");
      if ((term.cpcUsd ?? 0) >= 2 && (term.adsCompetition ?? 0) >= 0.65)
        reasons.push("paid_pressure");
      if (opportunity.trend.direction === "growing")
        reasons.push("growing_demand");
      if (existing) reasons.push("existing_keyword");
      if (duplicateCount) reasons.push("duplicate_observation");
      if (business.label === "low" || business.label === "unknown")
        reasons.push("weak_business_fit");
      if (!hasMeasurement || opportunity.usedWeight < 55)
        reasons.push("limited_measurements");
      const opportunityScore = hasMeasurement ? opportunity.score : null;
      const providerKeyword =
        row.provider === "dataforseo" &&
        providerKeywordTextRunIds?.has(row.researchId)
          ? term.keyword
          : null;
      return {
        candidateId: row.candidateId,
        researchId: row.researchId,
        country: row.country,
        language: row.language,
        observedAt: row.observedAt,
        provider: row.provider,
        capability: row.capability,
        keyword: existing?.keyword ?? matchingSeed?.text ?? providerKeyword,
        keywordSource: existing
          ? "strategy"
          : matchingSeed
            ? "research_seed"
            : providerKeyword
              ? "provider"
              : null,
        monthlySearchVolumeBand: monthlySearchVolumeBand(term.searchVolume),
        keywordDifficultyBand: keywordDifficultyBand(term.organicDifficulty),
        opportunityScore,
        trend: opportunity.trend.direction,
        intentGroup: intentClass,
        businessRelevance: business.label,
        duplicateCount,
        alreadySaved: Boolean(existing),
        recommended:
          !existing &&
          opportunityScore !== null &&
          ((business.label === "high" && opportunityScore >= 60) ||
            (business.label === "medium" &&
              intentClass === "commercial" &&
              opportunityScore >= 70)),
        suggestedCluster,
        theme,
        reasons,
      };
    }),
  };
}
