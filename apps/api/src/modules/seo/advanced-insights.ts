import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError, hash } from "../../shared.ts";
import { backlinkResult } from "./advanced-backlink-contract.ts";
import {
  geoObservation,
  type GeoObservation,
} from "./advanced-geo-contract.ts";
import {
  matchesGeoQuestion,
  retainedAdvancedRows,
} from "./advanced-evidence.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSite, seoTenant } from "./intelligence-store.ts";
import { SEO_READ, SEO_MANAGE } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";
import { briefDocument } from "./strategy-content-contract.ts";
import { createStrategyMeasure } from "./strategy-measures.ts";

type InsightKind =
  "reclaim" | "review_target" | "partner" | "citation_gap" | "landing_page_gap";
type Insight = {
  id: string;
  kind: InsightKind;
  source: "backlinks" | "geo";
  title: string;
  priority: "low" | "medium" | "high";
  opportunityScore: number;
  landingUrl: string | null;
  geoPromptId: string | null;
  observedAt: string;
  evidence: {
    code: string;
    researchId: string;
    coverage: string;
    sampleCount?: number;
    domain?: string;
    question?: string;
    clusterId?: string | null;
    locale?: string;
    geography?: string;
  };
};
const scoreByKind: Record<InsightKind, number> = {
  review_target: 80,
  reclaim: 65,
  citation_gap: 60,
  landing_page_gap: 45,
  partner: 35,
};
function fromEvidence(
  kind: InsightKind,
  data: Omit<Insight, "id" | "kind" | "priority" | "opportunityScore">,
  key: unknown,
): Insight {
  const score = scoreByKind[kind];
  return {
    ...data,
    id: hash([kind, key]),
    kind,
    priority: score >= 75 ? "high" : score >= 50 ? "medium" : "low",
    opportunityScore: score,
  };
}
const ownEntity = (entity: GeoObservation["mentions"][number]) =>
  entity.kind !== "competitor";

export async function listAdvancedInsights(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ, "advanced");
  const site = await seoSite(tx, scope, websiteId);
  const days = researchEvidenceDays(entitlement);
  const [links, answers] = await Promise.all([
    retainedAdvancedRows(
      tx,
      scope,
      websiteId,
      "backlinkIntelligence",
      days,
      24,
    ),
    retainedAdvancedRows(tx, scope, websiteId, "aiSearchVisibility", days, 80),
  ]);
  const insights = new Map<string, Insight>();
  const ownDomain = new URL(site.url).hostname.replace(/^www\./, "");
  const kinds = new Set<string>();
  for (const row of links) {
    const parsed = backlinkResult.safeParse(row.result);
    if (!parsed.success || !row.observedAt) continue;
    const record = parsed.data;
    const scopeKey = hash([
      record.mode,
      record.domain,
      record.state,
      record.competitor,
      record.target,
    ]);
    if (kinds.has(scopeKey)) continue;
    kinds.add(scopeKey);
    for (const opportunity of record.opportunities) {
      // The competitor gap is a review candidate only. External link/anchor
      // strings stay in native evidence and cannot decide an outgoing action.
      if (opportunity.kind !== "partner" && record.competitor) continue;
      const landingUrl = opportunity.targetUrl
        ? seoPageUrl(opportunity.targetUrl, site.url)
        : null;
      if (opportunity.kind !== "partner" && !landingUrl) continue;
      const title =
        opportunity.kind === "reclaim"
          ? "Review a lost link to this page"
          : opportunity.kind === "review_target"
            ? "Review the backlink target response"
            : "Review a referring-domain gap";
      const insight = fromEvidence(
        opportunity.kind,
        {
          source: "backlinks",
          title,
          landingUrl,
          geoPromptId: null,
          observedAt: row.observedAt.toISOString(),
          evidence: {
            code: opportunity.evidence,
            researchId: row.id,
            coverage: record.coverage,
            domain: opportunity.domain,
          },
        },
        [websiteId, opportunity.key],
      );
      if (!insights.has(insight.id)) insights.set(insight.id, insight);
    }
  }
  const geoRows = answers.flatMap((row) => {
    const parsed = geoObservation.safeParse(row.result);
    return parsed.success &&
      row.observedAt &&
      parsed.data.sampleCount === 1 &&
      parsed.data.quality === "answer"
      ? [{ id: row.id, ...parsed.data }]
      : [];
  });
  const prompts = await tx.seoGeoPrompt.findMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      id: { in: [...new Set(geoRows.map((row) => row.promptId))] },
      active: true,
    },
  });
  for (const prompt of prompts) {
    const candidates = geoRows.filter(
      (sample) =>
        sample.promptId === prompt.id &&
        matchesGeoQuestion(prompt, sample) &&
        sample.mentions.some(
          ({ kind, cited }) => kind !== "competitor" && cited !== null,
        ),
    );
    const first = candidates[0];
    if (!first) continue;
    const comparable = candidates.filter(
      (row) => row.comparisonKey === first.comparisonKey,
    );
    if (comparable.length < 2) continue;
    const competitorCited = comparable.some((row) =>
      row.mentions.some(
        ({ kind, cited }) => kind === "competitor" && cited === true,
      ),
    );
    const ownCitations = comparable.some((row) =>
      row.mentions.filter(ownEntity).some(({ cited }) => cited === true),
    );
    const ownUrls = comparable.flatMap((row) =>
      row.citations.filter(
        ({ role, domain, landingPage }) =>
          role === "citation" &&
          landingPage &&
          domain.replace(/^www\./, "") === ownDomain,
      ),
    );
    if (ownCitations && ownUrls.length) continue;
    if (!ownCitations && !competitorCited) continue;
    const kind = ownCitations ? "landing_page_gap" : "citation_gap";
    const insight = fromEvidence(
      kind,
      {
        source: "geo",
        title: ownCitations
          ? "Review the cited page mapping"
          : "Review coverage for a competing citation",
        landingUrl: null,
        geoPromptId: prompt.id,
        observedAt: first.observedAt,
        evidence: {
          code:
            kind === "citation_gap"
              ? "competitor_cited_in_comparable_samples"
              : "owned_citation_no_mapped_landing",
          researchId: first.id,
          coverage: "observed_search_samples",
          sampleCount: comparable.length,
          question: prompt.question,
          clusterId: prompt.keywordClusterId,
          locale: prompt.language,
          geography: prompt.country,
        },
      },
      [websiteId, prompt.id, first.comparisonKey],
    );
    insights.set(insight.id, insight);
  }
  const items = [...insights.values()]
    .sort(
      (a, b) =>
        b.opportunityScore - a.opportunityScore ||
        b.observedAt.localeCompare(a.observedAt),
    )
    .slice(0, 40);
  const measures = items.length
    ? await tx.seoStrategyMeasure.findMany({
        where: {
          ...seoTenant(scope),
          websiteId,
          advancedSourceKey: { in: items.map(({ id }) => id) },
        },
        select: { id: true, advancedSourceKey: true },
      })
    : [];
  const bySource = new Map(
    measures.map(({ id, advancedSourceKey }) => [advancedSourceKey, id]),
  );
  return {
    items: items.map((insight) => ({
      ...insight,
      measureId: bySource.get(insight.id) ?? null,
    })),
  };
}

export async function selectAdvancedInsight(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const { items } = await listAdvancedInsights(tx, scope, websiteId);
  const match = items.find((item) => item.id === id);
  if (!match) throw new DomainError("SEO_ADVANCED_INSIGHT_NOT_FOUND", 404);
  return match;
}

export async function recordAdvancedInsightMeasure(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "advanced");
  const insight = await selectAdvancedInsight(tx, scope, websiteId, id);
  return createStrategyMeasure(
    tx,
    scope,
    {
      websiteId,
      title: insight.title,
      kind:
        insight.kind === "review_target"
          ? "technical"
          : insight.source === "geo"
            ? "content_new"
            : "other",
      landingUrl: insight.landingUrl ?? undefined,
      expectedEffect:
        insight.source === "geo"
          ? "Evaluate site citations across comparable observations."
          : "Review link evidence and measure any subsequent change.",
    },
    {
      key: insight.id,
      researchId: insight.evidence.researchId,
      kind: insight.kind,
    },
  );
}

export async function advancedBriefTemplate(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const insight = await selectAdvancedInsight(tx, scope, websiteId, id);
  const question = insight.evidence.question;
  const topic = question?.slice(0, 200) ?? insight.title;
  const source =
    insight.source === "geo"
      ? "Observed AI search samples"
      : "DataForSEO backlink evidence";
  const document = briefDocument.parse({
    topic,
    objective:
      "Verify project evidence and identify relevant updates for a reader.",
    kind: insight.landingUrl ? "refresh" : "blog",
    locale: insight.evidence.locale ?? "en",
    audience: "Readers researching this question",
    intent: "Evaluate observed evidence",
    primaryKeyword: topic,
    secondaryKeywords: [],
    sources: [{ label: source, reference: insight.evidence.researchId }],
    competitorInsights:
      insight.source === "geo"
        ? [
            "Review content corresponding to citations recorded in comparable search samples.",
          ]
        : [],
    outline: [
      "Address the reader question",
      "Show sources and limitations",
      "Review links to relevant pages",
    ],
    headings: [],
    seoTitle: topic.slice(0, 70),
    metaDescription:
      "Review trustworthy information, source evidence and the steps available to readers.",
    internalLinks: [],
    questions: question ? [question] : [],
    conversionGoal: "Choose the relevant verified business goal during review.",
    successCriteria: [
      insight.source === "geo"
        ? "Compare the citation share of registered entities over comparable samples."
        : "Review referring domains and link retention from the provider history.",
    ],
    ...(insight.landingUrl ? { targetUrl: insight.landingUrl } : {}),
    ...(insight.evidence.clusterId
      ? { clusterId: insight.evidence.clusterId }
      : {}),
  });
  return { document };
}
