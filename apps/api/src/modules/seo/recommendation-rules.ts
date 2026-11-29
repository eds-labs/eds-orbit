import { createHash } from "node:crypto";
import { z } from "zod";
import type { SeoMetrics, SeoPeriod } from "./report-contract.ts";

const DAY_MS = 86_400_000;
export const SEO_RECOMMENDATION_RULE_VERSION = "1";
export const seoRecommendationStatuses = [
  "open",
  "accepted",
  "in_progress",
  "resolved",
  "dismissed",
] as const;
export const seoRecommendationPriorities = [
  "critical",
  "high",
  "medium",
  "low",
] as const;
export const seoRecommendationCategories = [
  "performance",
  "indexing",
  "sitemap",
  "content",
] as const;

export const seoRecommendationThresholds = z.strictObject({
  minImpressions: z.int().min(1).max(1_000_000).default(100),
  minClicks: z.int().min(1).max(1_000_000).default(20),
  ctrFloor: z.number().min(0.0001).max(1).default(0.02),
  rankLoss: z.number().min(0.1).max(100).default(3),
  clickLossRatio: z.number().min(0.01).max(1).default(0.25),
  growthRatio: z.number().min(0.01).max(10).default(0.3),
  minCompetingPageShare: z.number().min(0.01).max(0.5).default(0.2),
  minContentAgeDays: z.int().min(1).max(730).default(90),
  minTitleLength: z.int().min(1).max(70).default(30),
  minDescriptionLength: z.int().min(1).max(170).default(70),
});
type Thresholds = z.output<typeof seoRecommendationThresholds>;
type MetricRow = SeoMetrics & { key: string; comparison?: SeoMetrics | null };
export type SeoQueryPageMetric = {
  query: string;
  page: string;
  impressions: number;
};
export type SeoContentFact = {
  entryId: string;
  siteId: string;
  url: string;
  title: string;
  locale: string;
  revision: number;
  lastPublishedAt: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
};
type Inspection = {
  url: string;
  verdict?: string | null;
  indexingState?: string | null;
  lastCrawlTime?: string | null;
  googleCanonical?: string | null;
  userCanonical?: string | null;
};
type Sitemap = {
  path: string;
  errors?: number | null;
  warnings?: number | null;
  isPending?: boolean | null;
  fetchedAt?: string | null;
};
export type SeoRecommendationAnalysis = {
  websiteUrl: string;
  period: SeoPeriod;
  comparisonPeriod?: SeoPeriod | null;
  pages?: readonly MetricRow[];
  keywords?: readonly MetricRow[];
  queryPages?: readonly SeoQueryPageMetric[];
  inspections?: readonly Inspection[];
  sitemaps?: readonly Sitemap[];
  content?: readonly SeoContentFact[];
  persistKeywords: boolean;
  thresholds?: z.input<typeof seoRecommendationThresholds>;
};

export type SeoRecommendationDraft = {
  key: string;
  category: (typeof seoRecommendationCategories)[number];
  priority: (typeof seoRecommendationPriorities)[number];
  source:
    | "search_console"
    | "google_url_inspection"
    | "google_sitemaps"
    | "cms"
    | "search_console_and_cms";
  url: string | null;
  ruleVersion: string;
  confidence: "high" | "medium" | "low";
  message: string;
  evidence: {
    rule: string;
    keyword?: string;
    entryId?: string;
    siteId?: string;
    current?: SeoMetrics;
    previous?: SeoMetrics;
    comparisonPeriod?: SeoPeriod;
    sourceObservedAt?: string;
    facts?: Record<
      string,
      string | number | boolean | null | Array<string | number>
    >;
  };
};

export function isSeoLowCtr(
  metric: Pick<SeoMetrics, "ctr" | "impressions">,
  minImpressions = 100,
  ctrFloor = 0.02,
) {
  return (
    metric.impressions !== null &&
    metric.impressions >= minImpressions &&
    metric.ctr !== null &&
    metric.ctr < ctrFloor
  );
}

/** URLs printed in durable evidence exclude credentials, parameters and fragments. */
export function seoPageUrl(value: string, websiteUrl?: string) {
  if (!value || value.length > 2048 || /\p{C}/u.test(value)) return null;
  const url = URL.parse(value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  if (websiteUrl) {
    const website = URL.parse(websiteUrl);
    if (!website || url.origin !== website.origin) return null;
    const root = website.pathname.replace(/\/$/, "");
    if (root && url.pathname !== root && !url.pathname.startsWith(root + "/"))
      return null;
  }
  return url.href;
}

const copyMetrics = ({
  clicks,
  impressions,
  ctr,
  position,
}: SeoMetrics): SeoMetrics => ({ clicks, impressions, ctr, position });
const keyOf = (rule: string, resource: string) =>
  createHash("sha256")
    .update(JSON.stringify([rule, resource]))
    .digest("hex");

type Add = (
  rule: string,
  resource: string,
  draft: Omit<SeoRecommendationDraft, "key" | "ruleVersion" | "evidence">,
  evidence?: Omit<SeoRecommendationDraft["evidence"], "rule">,
) => void;

function comparable(
  period: SeoPeriod,
  previous?: SeoPeriod | null,
): previous is SeoPeriod {
  if (!previous || previous.endDate >= period.startDate) return false;
  const duration = Date.parse(period.endDate) - Date.parse(period.startDate);
  return (
    duration >= 0 &&
    duration === Date.parse(previous.endDate) - Date.parse(previous.startDate)
  );
}

function performance(
  add: Add,
  row: MetricRow,
  url: string | null,
  cfg: Thresholds,
  previousPeriod: SeoPeriod | null,
) {
  const keyword = url ? undefined : row.key;
  const quality = {
    source: "search_console",
    category: "performance",
    url,
  } as const;
  const evidence = {
    current: copyMetrics(row),
    ...(keyword ? { keyword } : {}),
  };
  const enough = (row.impressions ?? 0) >= cfg.minImpressions;
  if (
    keyword &&
    enough &&
    row.position !== null &&
    row.position >= 4 &&
    row.position <= 20
  )
    add(
      "quick_win_keyword",
      keyword,
      {
        ...quality,
        priority: "medium",
        confidence: "medium",
        message:
          "Review search intent and improve the most relevant ranking page.",
      },
      evidence,
    );
  if (isSeoLowCtr(row, cfg.minImpressions, cfg.ctrFloor))
    add(
      url ? "underperforming_landing_page" : "high_impressions_low_ctr",
      url ?? row.key,
      {
        ...quality,
        priority: "medium",
        confidence: "medium",
        message: url
          ? "Review the landing page title, description and intent alignment."
          : "Compare the search snippet with the query intent and review the relevant page metadata.",
      },
      evidence,
    );

  const prior = row.comparison;
  if (
    !previousPeriod ||
    !prior ||
    !enough ||
    (prior.impressions ?? 0) < cfg.minImpressions
  )
    return;
  const comparison = {
    ...evidence,
    previous: copyMetrics(prior),
    comparisonPeriod: previousPeriod,
  };
  if (
    row.position !== null &&
    prior.position !== null &&
    row.position > 0 &&
    prior.position > 0 &&
    row.position - prior.position >= cfg.rankLoss
  )
    add(
      url ? "page_ranking_loss" : "keyword_ranking_loss",
      url ?? row.key,
      {
        ...quality,
        priority: "high",
        confidence: "medium",
        message:
          "Investigate the measured ranking loss using device, country and page context.",
      },
      comparison,
    );
  if (
    row.clicks !== null &&
    prior.clicks !== null &&
    prior.clicks >= cfg.minClicks &&
    (prior.clicks - row.clicks) / prior.clicks >= cfg.clickLossRatio
  )
    add(
      url ? "page_click_loss" : "keyword_click_loss",
      url ?? row.key,
      {
        ...quality,
        priority: "high",
        confidence: "medium",
        message:
          "Investigate the click decline alongside impressions, position, seasonality and site changes.",
      },
      comparison,
    );
  if (
    keyword &&
    row.clicks !== null &&
    prior.clicks !== null &&
    prior.clicks >= cfg.minClicks &&
    (row.clicks - prior.clicks) / prior.clicks >= cfg.growthRatio
  )
    add(
      "growing_query",
      keyword,
      {
        ...quality,
        priority: "medium",
        confidence: "medium",
        message:
          "Review which pages gained clicks and keep their coverage current.",
      },
      comparison,
    );
}

function sourceTime(timestamp: string | null | undefined) {
  return timestamp && Number.isFinite(Date.parse(timestamp))
    ? { sourceObservedAt: new Date(timestamp).toISOString() }
    : {};
}

function technical(add: Add, input: SeoRecommendationAnalysis) {
  for (const item of input.inspections ?? []) {
    const url = seoPageUrl(item.url, input.websiteUrl);
    if (!url) continue;
    const observed = sourceTime(item.lastCrawlTime);
    const quality = {
      category: "indexing",
      source: "google_url_inspection",
      url,
    } as const;
    if (
      item.verdict === "FAIL" ||
      [
        "BLOCKED_BY_META_TAG",
        "BLOCKED_BY_HTTP_HEADER",
        "BLOCKED_BY_ROBOTS_TXT",
      ].includes(item.indexingState ?? "")
    )
      add(
        "indexing_problem",
        url,
        {
          ...quality,
          priority: "high",
          confidence: "high",
          message:
            "Review the saved URL Inspection verdict and verify that indexability matches the page's intent.",
        },
        {
          ...observed,
          facts: {
            verdict: item.verdict ?? null,
            indexingState: item.indexingState ?? null,
          },
        },
      );
    const googleCanonical =
      item.googleCanonical && seoPageUrl(item.googleCanonical);
    const userCanonical = item.userCanonical && seoPageUrl(item.userCanonical);
    if (googleCanonical && userCanonical && googleCanonical !== userCanonical)
      add(
        "canonical_mismatch",
        url,
        {
          ...quality,
          priority: "high",
          confidence: "high",
          message:
            "Compare the declared canonical with the URL selected by Google and review conflicting signals.",
        },
        { ...observed, facts: { googleCanonical, userCanonical } },
      );
  }
  for (const item of input.sitemaps ?? []) {
    const url = seoPageUrl(item.path, input.websiteUrl);
    if (!url || !((item.errors ?? 0) > 0 || (item.warnings ?? 0) > 0)) continue;
    add(
      "sitemap_errors",
      url,
      {
        url,
        category: "sitemap",
        source: "google_sitemaps",
        confidence: "high",
        priority: (item.errors ?? 0) > 0 ? "high" : "medium",
        message:
          "Review the reported sitemap processing errors or warnings in Search Console.",
      },
      {
        ...sourceTime(item.fetchedAt),
        facts: {
          errors: item.errors ?? null,
          warnings: item.warnings ?? null,
          isPending: item.isPending ?? null,
        },
      },
    );
  }
}

function cmsContent(
  add: Add,
  input: SeoRecommendationAnalysis,
  pages: ReadonlyMap<string, MetricRow>,
  cfg: Thresholds,
  previousPeriod: SeoPeriod | null,
) {
  for (const item of input.content ?? []) {
    const url = seoPageUrl(item.url, input.websiteUrl);
    if (!url) continue;
    const id = { entryId: item.entryId, siteId: item.siteId };
    const resource = JSON.stringify([item.siteId, item.entryId, url]);
    const lengths = {
      titleLength: item.metaTitle?.trim().length ?? 0,
      descriptionLength: item.metaDescription?.trim().length ?? 0,
    };
    if (
      lengths.titleLength < cfg.minTitleLength ||
      lengths.descriptionLength < cfg.minDescriptionLength
    )
      add(
        "cms_metadata_review",
        resource,
        {
          url,
          category: "content",
          source: "cms",
          priority: "medium",
          confidence: "high",
          message:
            "Review the saved CMS SEO title and description for this published revision.",
        },
        { ...id, facts: { ...lengths, revision: item.revision } },
      );

    const metrics = pages.get(url);
    const prior = metrics?.comparison;
    if (
      !previousPeriod ||
      !metrics ||
      metrics.clicks === null ||
      !prior ||
      prior.clicks === null ||
      (metrics.impressions ?? 0) < cfg.minImpressions ||
      (prior.impressions ?? 0) < cfg.minImpressions ||
      prior.clicks < cfg.minClicks ||
      (prior.clicks - metrics.clicks) / prior.clicks < cfg.clickLossRatio ||
      !item.lastPublishedAt
    )
      continue;
    const ageDays = Math.floor(
      (Date.parse(input.period.endDate) - Date.parse(item.lastPublishedAt)) /
        DAY_MS,
    );
    if (!Number.isFinite(ageDays) || ageDays < cfg.minContentAgeDays) continue;
    add(
      "content_refresh_hypothesis",
      resource,
      {
        url,
        category: "content",
        source: "search_console_and_cms",
        priority: "medium",
        confidence: "low",
        message:
          "Consider updating this article after reviewing the click decline, search intent and other explanations.",
      },
      {
        ...id,
        current: copyMetrics(metrics),
        previous: copyMetrics(prior),
        comparisonPeriod: previousPeriod,
        facts: { ageDays, revision: item.revision },
      },
    );
  }
}

const terms = (value: string) =>
  new Set(
    value
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]{2,}/gu) ?? [],
  );
function keywordOpportunities(
  add: Add,
  input: SeoRecommendationAnalysis,
  keywords: readonly MetricRow[],
  cfg: Thresholds,
) {
  const byQuery = new Map<string, Map<string, number>>();
  for (const row of input.queryPages ?? []) {
    const url = seoPageUrl(row.page, input.websiteUrl);
    if (!url || !Number.isFinite(row.impressions) || row.impressions <= 0)
      continue;
    const pages = byQuery.get(row.query) ?? new Map<string, number>();
    pages.set(url, Math.max(row.impressions, pages.get(url) ?? 0));
    byQuery.set(row.query, pages);
  }
  const content = (input.content ?? [])
    .filter((item) => seoPageUrl(item.url, input.websiteUrl))
    .sort(
      (a, b) =>
        a.url.localeCompare(b.url, "en") ||
        a.entryId.localeCompare(b.entryId, "en"),
    );
  const contentUrls = new Set(content.map((item) => seoPageUrl(item.url)!));
  const titleTerms = content.map((item) => ({
    ...item,
    terms: terms(item.title),
  }));
  for (const row of keywords) {
    if ((row.impressions ?? 0) < cfg.minImpressions) continue;
    const query = row.key;
    const pageRows = [...(byQuery.get(query) ?? [])].sort(
      ([a, impressionsA], [b, impressionsB]) =>
        impressionsB - impressionsA || a.localeCompare(b, "en"),
    );
    const observedImpressions = pageRows.reduce(
      (sum, [, count]) => sum + count,
      0,
    );
    if (
      pageRows.length >= 2 &&
      pageRows[0][1] >= cfg.minImpressions &&
      pageRows[1][1] >= observedImpressions * cfg.minCompetingPageShare
    )
      add(
        "cannibalization_hypothesis",
        query,
        {
          url: pageRows[0][0],
          category: "performance",
          source: "search_console",
          priority: "medium",
          confidence: "low",
          message:
            "Review whether multiple ranking URLs serve the same intent and whether their roles should be clarified.",
        },
        {
          keyword: query,
          current: copyMetrics(row),
          facts: {
            observedImpressions,
            observedPages: pageRows.slice(0, 5).map(([url]) => url),
            pageImpressions: pageRows
              .slice(0, 5)
              .map(([, impressions]) => impressions),
          },
        },
      );
    if (
      !content.length ||
      !pageRows.length ||
      pageRows.some(([url]) => contentUrls.has(url))
    )
      continue;
    const queryTerms = terms(query);
    if (
      queryTerms.size < 2 ||
      titleTerms.some((item) =>
        [...queryTerms].every((word) => item.terms.has(word)),
      )
    )
      continue;
    add(
      "new_blog_topic_hypothesis",
      JSON.stringify([content[0].siteId, query]),
      {
        url: null,
        category: "content",
        source: "search_console_and_cms",
        priority: "low",
        confidence: "low",
        message:
          "Check the CMS for existing coverage and validate the intent before proposing a new article.",
      },
      {
        keyword: query,
        current: copyMetrics(row),
        siteId: content[0].siteId,
        facts: {
          observedLandingPages: pageRows.length,
          reviewedCmsEntries: content.length,
        },
      },
    );
  }

  for (const source of titleTerms) {
    const related = titleTerms
      .filter((target) => {
        if (
          target.entryId === source.entryId ||
          target.locale !== source.locale ||
          target.url === source.url
        )
          return false;
        return (
          [...source.terms].filter((word) => target.terms.has(word)).length >= 2
        );
      })
      .slice(0, 3);
    if (!related.length) continue;
    add(
      "internal_link_hypothesis",
      JSON.stringify([source.siteId, source.entryId, source.url]),
      {
        url: source.url,
        category: "content",
        source: "cms",
        priority: "low",
        confidence: "low",
        message:
          "Review whether contextually relevant links to the related published entries would help readers.",
      },
      {
        entryId: source.entryId,
        siteId: source.siteId,
        facts: { suggestedUrls: related.map((item) => item.url) },
      },
    );
  }
}

/** Conclusions are bounded by the rows supplied and no absence implies recovery. */
export function runSeoRecommendationRules(
  input: SeoRecommendationAnalysis,
): SeoRecommendationDraft[] {
  const thresholds = seoRecommendationThresholds.parse(input.thresholds ?? {});
  const previous = comparable(input.period, input.comparisonPeriod)
    ? input.comparisonPeriod
    : null;
  const drafts = new Map<string, SeoRecommendationDraft>();
  const add: Add = (rule, resource, draft, evidence) => {
    const key = keyOf(rule, resource);
    drafts.set(key, {
      ...draft,
      key,
      ruleVersion: SEO_RECOMMENDATION_RULE_VERSION,
      evidence: { rule, ...evidence },
    });
  };
  const pages = new Map<string, MetricRow>();
  for (const row of input.pages ?? []) {
    const url = seoPageUrl(row.key, input.websiteUrl);
    if (!url) continue;
    pages.set(url, row);
    performance(add, row, url, thresholds, previous);
  }
  const keywords = input.persistKeywords
    ? (input.keywords ?? []).filter(
        (row) =>
          row.key.trim() && row.key.length <= 256 && !/\p{C}/u.test(row.key),
      )
    : [];
  for (const row of keywords) performance(add, row, null, thresholds, previous);
  technical(add, input);
  cmsContent(add, input, pages, thresholds, previous);
  keywordOpportunities(add, input, keywords, thresholds);
  return [...drafts.values()].sort(
    (a, b) =>
      seoRecommendationPriorities.indexOf(a.priority) -
        seoRecommendationPriorities.indexOf(b.priority) ||
      a.key.localeCompare(b.key, "en"),
  );
}
