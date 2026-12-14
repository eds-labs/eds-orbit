import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ToolContext } from "../../platform/agents/tools/registry.ts";
import { SEO_READ_SCOPE } from "../../platform/mcp/scopes.ts";
import { readOperation } from "../../platform/tasks/operation-tools.ts";
import {
  analyzeKeywordResearch,
  keywordDifficultyBands,
  maxAnalyzedResearchRuns,
  monthlySearchVolumeBands,
  researchAnalysisReasons,
  researchKeywordSources,
} from "./keyword-research-analysis.ts";
import { SEO_MANAGE } from "./permissions.ts";

const relevance = z.enum(["high", "medium", "low", "unknown"]);
const intentGroup = z.enum(["commercial", "informational", "navigational"]);
const trend = z.enum(["growing", "stable", "declining"]);
const input = z.strictObject({
  websiteId: z.uuid(),
  researchIds: z.array(z.uuid()).min(1).max(maxAnalyzedResearchRuns),
  includeProviderKeywordText: z.boolean().default(false),
  focusTerms: z.array(z.string().trim().min(2).max(100)).max(12).default([]),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/)
    .optional(),
  intentGroup: intentGroup.optional(),
  trend: trend.optional(),
  businessRelevance: relevance.optional(),
  minOpportunityScore: z.int().min(0).max(100).optional(),
  availability: z.enum(["all", "new", "saved"]).default("all"),
  sort: z
    .enum(["opportunity", "businessRelevance", "observedAt"])
    .default("businessRelevance"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  limit: z.int().min(1).max(15).default(10),
  offset: z.int().min(0).max(800).default(0),
});

const providerKeywordTextGrant = z.strictObject({
  grantId: z.uuid(),
  projectId: z.uuid(),
  websiteId: z.uuid(),
  researchIds: z.array(z.uuid()).min(1).max(maxAnalyzedResearchRuns),
  expiresAt: z.iso.datetime(),
  rightsReference: z.string().trim().min(1).max(200),
});

const output = z.strictObject({
  websiteId: z.uuid(),
  dataMode: z.literal("orbit_derived"),
  scoreVersion: z.literal("seo-opportunity-v1"),
  runs: z
    .array(
      z.strictObject({
        researchId: z.uuid(),
        source: z.string(),
        capability: z.string(),
        status: z.string(),
        observedAt: z.iso.datetime().nullable(),
        hasRetainedResults: z.boolean(),
        url: z.url(),
      }),
    )
    .max(maxAnalyzedResearchRuns),
  items: z
    .array(
      z.strictObject({
        researchId: z.uuid(),
        candidateId: z.string().regex(/^[a-f0-9]{64}$/),
        country: z.string(),
        language: z.string(),
        observedAt: z.iso.datetime(),
        keyword: z.string().max(160).nullable(),
        keywordSource: z.enum(researchKeywordSources).nullable(),
        monthlySearchVolumeBand: z.enum(monthlySearchVolumeBands).nullable(),
        keywordDifficultyBand: z.enum(keywordDifficultyBands).nullable(),
        intentGroup: intentGroup.nullable(),
        trend: trend.nullable(),
        businessRelevance: relevance,
        opportunityScore: z.int().min(0).max(100).nullable(),
        duplicateCount: z.int().nonnegative(),
        alreadySaved: z.boolean(),
        suggestedCluster: z
          .strictObject({ id: z.uuid(), name: z.string().max(100) })
          .nullable(),
        theme: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        reasons: z
          .array(z.enum(researchAnalysisReasons))
          .max(researchAnalysisReasons.length),
        recommendation: z.enum(["propose_adoption", "review", "already_saved"]),
      }),
    )
    .max(15),
  total: z.int().nonnegative(),
  nextOffset: z.int().nonnegative().nullable(),
});

type Input = z.output<typeof input>;
type Candidate = Awaited<
  ReturnType<typeof analyzeKeywordResearch>
>["candidates"][number];

export function keywordResearchUrl(
  projectId: string,
  websiteId: string,
  researchId: string,
) {
  const url = new URL(
    `/p/${encodeURIComponent(projectId)}/seo/keyword-research`,
    loadConfig().APP_ORIGIN,
  );
  url.search = new URLSearchParams({
    website: websiteId,
    research: researchId,
  }).toString();
  return url.href;
}

function recommendation(candidate: Candidate) {
  if (candidate.alreadySaved) return "already_saved";
  return candidate.recommended ? "propose_adoption" : "review";
}

const relevanceWeight = { high: 3, medium: 2, low: 1, unknown: 0 };

function compareCandidates(a: Candidate, b: Candidate, args: Input) {
  const direction = args.direction === "asc" ? 1 : -1;
  const byTime = +a.observedAt - +b.observedAt;
  const byRelevance =
    relevanceWeight[a.businessRelevance] - relevanceWeight[b.businessRelevance];
  const byScore =
    a.opportunityScore !== null && b.opportunityScore !== null
      ? a.opportunityScore - b.opportunityScore
      : 0;
  if (
    args.sort === "opportunity" &&
    (a.opportunityScore === null) !== (b.opportunityScore === null)
  ) {
    return a.opportunityScore === null ? 1 : -1;
  }
  const byPrimary =
    args.sort === "observedAt"
      ? byTime
      : args.sort === "businessRelevance"
        ? byRelevance
        : byScore;
  return (
    direction * byPrimary ||
    -byScore ||
    -byTime ||
    a.candidateId.localeCompare(b.candidateId)
  );
}

function providerKeywordTextRunIds(
  scope: Scope,
  args: Input,
  channel: ToolContext["channel"],
) {
  if (!args.includeProviderKeywordText || channel?.kind !== "mcp") return;
  const config = loadConfig();
  if (config.ORBIT_SEO_MCP_PROVIDER_KEYWORD_TEXT !== "true") return;
  let configured: unknown;
  try {
    configured = JSON.parse(config.ORBIT_SEO_MCP_PROVIDER_KEYWORD_TEXT_GRANT);
  } catch {
    return;
  }
  const grant = providerKeywordTextGrant.safeParse(configured);
  if (!grant.success) return;
  const { grantId, projectId, websiteId, researchIds, expiresAt } = grant.data;
  if (
    grantId !== channel.grantId ||
    projectId !== scope.projectId ||
    websiteId !== args.websiteId ||
    Date.parse(expiresAt) <= Date.now()
  )
    return;
  return new Set(researchIds);
}

async function researchPage(
  tx: DbTx,
  scope: Scope,
  args: Input,
  recommendations: boolean,
  channel: ToolContext["channel"],
) {
  const { websiteId, researchIds, focusTerms, limit, offset } = args;
  const { runs, candidates } = await analyzeKeywordResearch(
    tx,
    scope,
    websiteId,
    researchIds,
    focusTerms,
    providerKeywordTextRunIds(scope, args, channel),
  );
  const matching = candidates
    .filter((candidate) => {
      if (recommendations && candidate.alreadySaved) return false;
      return (
        (!args.country || candidate.country === args.country) &&
        (!args.language || candidate.language === args.language) &&
        (!args.intentGroup || candidate.intentGroup === args.intentGroup) &&
        (!args.trend || candidate.trend === args.trend) &&
        (!args.businessRelevance ||
          candidate.businessRelevance === args.businessRelevance) &&
        (args.minOpportunityScore === undefined ||
          (candidate.opportunityScore !== null &&
            candidate.opportunityScore >= args.minOpportunityScore)) &&
        (args.availability === "all" ||
          candidate.alreadySaved === (args.availability === "saved"))
      );
    })
    .sort((a, b) => {
      if (recommendations) {
        const byRecommendation =
          Number(recommendation(b) === "propose_adoption") -
          Number(recommendation(a) === "propose_adoption");
        if (byRecommendation) return byRecommendation;
      }
      return compareCandidates(a, b, args);
    });

  // Keep the external surface a projection even when internal analysis evolves.
  const items = matching.slice(offset, offset + limit).map((candidate) => ({
    researchId: candidate.researchId,
    candidateId: candidate.candidateId,
    country: candidate.country,
    language: candidate.language,
    observedAt: candidate.observedAt.toISOString(),
    keyword: candidate.keyword,
    keywordSource: candidate.keywordSource,
    monthlySearchVolumeBand: candidate.monthlySearchVolumeBand,
    keywordDifficultyBand: candidate.keywordDifficultyBand,
    intentGroup: candidate.intentGroup,
    trend: candidate.trend,
    businessRelevance: candidate.businessRelevance,
    opportunityScore: candidate.opportunityScore,
    duplicateCount: candidate.duplicateCount,
    alreadySaved: candidate.alreadySaved,
    suggestedCluster: candidate.suggestedCluster,
    theme: candidate.theme,
    reasons: candidate.reasons,
    recommendation: recommendation(candidate),
  }));
  return {
    websiteId,
    dataMode: "orbit_derived",
    scoreVersion: "seo-opportunity-v1",
    runs: runs.map((run) => ({
      researchId: run.researchId,
      source: run.provider,
      capability: run.capability,
      status: run.status,
      observedAt: run.observedAt?.toISOString() ?? null,
      hasRetainedResults: run.hasRetainedResults,
      url: keywordResearchUrl(scope.projectId, websiteId, run.researchId),
    })),
    items,
    total: matching.length,
    nextOffset: offset + limit < matching.length ? offset + limit : null,
  };
}

const read = {
  module: "seo",
  feature: "seo",
  permission: SEO_MANAGE,
  mcpProjectRequired: true,
  mcpScopes: [SEO_READ_SCOPE],
  input,
  output,
} as const;

const catalog = (en: string, de: string) => ({
  title: { en, de },
  summary: { en, de },
  cost: "none" as const,
  dataClass: "customer_personal" as const,
});

export const keywordResearchReadTools = [
  readOperation({
    ...read,
    name: "seo_keyword_research_results",
    description:
      "Read Orbit-derived results from 1 to 8 retained keyword research runs for one website. Includes opaque candidate IDs, Orbit-owned keyword labels where available, monthly search-volume bands, keyword difficulty bands, scores, intent groups, trends, duplicates and run links. Filter by market, intent, relevance, trend or saved state. Sort and page up to 15 items at a time. Provider keyword text is available only for allowed saved runs and the approved MCP connection when explicitly requested with includeProviderKeywordText. Exact measurements and monthly series are available in Orbit. No provider or model call runs.",
    agent: catalog(
      "Inspect saved research results",
      "Gespeicherte Rechercheergebnisse auswerten",
    ),
    run: (tx, scope, args: Input, _prepared, channel) =>
      researchPage(tx, scope, args, false, channel),
  }),
  readOperation({
    ...read,
    input: input.extend({ availability: z.literal("new").default("new") }),
    name: "seo_keyword_research_recommendations",
    description:
      "Prioritize new candidates across up to 8 saved Orbit keyword research runs. Supply user-authorized focus terms to refine business relevance. Compare derived opportunity, search-volume and difficulty bands, intent, trend and cluster suggestions. Uses Orbit-owned labels where available. Request includeProviderKeywordText only for a granted MCP connection and approved saved runs. Use candidate IDs and their originating research IDs to propose the selected batch. Orbit presents the exact terms for owner approval. No provider or model call runs.",
    agent: catalog(
      "Recommend research candidates",
      "Recherche-Kandidaten empfehlen",
    ),
    run: (tx, scope, args: Input, _prepared, channel) =>
      researchPage(tx, scope, args, true, channel),
  }),
];
