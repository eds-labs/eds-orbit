import { createHash } from "node:crypto";
import { z } from "zod";
import type { SeoMetrics, SeoPeriod } from "./report-contract.ts";

const DAY_MS = 86_400_000;
export const SEO_RECOMMENDATION_RULE_VERSION = "2";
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
  "technical",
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
export type SeoCrawlRecommendationFinding = {
  auditRunId: string;
  observedAt: string;
  code: string;
  severity: "error" | "warning" | "info";
  url: string;
  evidence: Readonly<Record<string, string | number | boolean | null>>;
};

export type SeoInventoryRecommendationPage = {
  url: string;
  crawled: boolean;
  httpStatus: number | null;
  canonicalUrl: string | null;
  title: string | null;
  description: string | null;
  language: string | null;
  hreflang: readonly { language: string; url: string | null }[];
  internalLinks: readonly string[];
  mappedKeywordCount: number;
  lastPublishedAt: string | null;
  observedAt: string | null;
  noindex?: boolean | null;
};
export type SeoInventoryKeywordGap = {
  id: string;
  country: string;
  language: string;
  businessRelevance: number;
  observedSearchVolume: number | null;
  observedAt: string | null;
};

export type SeoInventoryLandingVariation = {
  trackingId: string;
  contextKey: string;
  observedAt: string;
  observations: number;
  pages: readonly { url: string; appearances: number }[];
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
  auditFindings?: readonly SeoCrawlRecommendationFinding[];
  content?: readonly SeoContentFact[];
  inventory?: readonly SeoInventoryRecommendationPage[];
  inventoryKeywordGaps?: readonly SeoInventoryKeywordGap[];
  inventoryLandingVariations?: readonly SeoInventoryLandingVariation[];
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
    | "crawl"
    | "cms"
    | "search_console_and_cms"
    | "content_inventory";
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
    Number.isFinite(metric.impressions) &&
    metric.impressions >= minImpressions &&
    metric.ctr !== null &&
    metric.ctr >= 0 &&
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

const crawlActions = {
  BROKEN_INTERNAL_LINK: {
    title: "Broken internal link",
    description:
      "The saved website crawl confirmed that a linked internal page returned an HTTP error.",
    action:
      "Update the link target or restore the destination, then verify the link on the source page.",
  },
  PAGE_HTTP_STATUS: {
    title: "Crawled page returned an HTTP error",
    description:
      "The saved website crawl received a 4xx or 5xx HTTP response for this URL.",
    action:
      "Verify whether this URL should be accessible, correct the status or update links that still point to it.",
  },
  REDIRECT_LOOP: {
    title: "Redirect loop",
    description:
      "The saved website crawl encountered a repeated URL while following this redirect chain.",
    action:
      "Remove the circular redirect and verify that the source reaches the intended destination.",
  },
  NOINDEX_IN_SITEMAP: {
    title: "Sitemap URL served with noindex",
    description:
      "A URL found in the sitemap returned a noindex directive during the saved crawl.",
    action:
      "Align the sitemap and noindex directive with the intended visibility of the page.",
  },
  SITEMAP_XML_INVALID: {
    title: "Invalid sitemap XML",
    description:
      "The saved website crawl could not parse the XML at this sitemap URL.",
    action:
      "Correct the sitemap XML and verify that the sitemap renders successfully.",
  },
  TITLE_MISSING: {
    title: "Missing HTML title",
    description:
      "The saved website crawl found no title element in the fetched HTML.",
    action:
      "Add a unique, descriptive title and verify it in the published HTML.",
  },
  TITLE_MULTIPLE: {
    title: "Multiple HTML titles",
    description:
      "The saved website crawl found multiple title elements in the fetched HTML.",
    action:
      "Keep one descriptive title in the published HTML and remove the extra elements.",
  },
  TITLE_DUPLICATE: {
    title: "Duplicate HTML title across pages",
    description:
      "The saved website crawl found the same title on more than one fetched page.",
    action:
      "Give each intended landing page a unique title that reflects its content.",
  },
  DESCRIPTION_MISSING: {
    title: "Missing meta description",
    description:
      "The saved website crawl found no meta description in the fetched HTML.",
    action:
      "Add a concise description that matches the page and verify it after publication.",
  },
  DESCRIPTION_MULTIPLE: {
    title: "Multiple meta descriptions",
    description:
      "The saved website crawl found multiple meta descriptions in the fetched HTML.",
    action:
      "Keep one description that matches the page and remove the extra tags.",
  },
  CANONICAL_MULTIPLE: {
    title: "Multiple HTML canonical URLs",
    description:
      "The saved website crawl found multiple canonical elements in the fetched HTML.",
    action:
      "Publish one canonical URL that matches the desired version of the page.",
  },
  CANONICAL_INVALID: {
    title: "Invalid HTML canonical URL",
    description:
      "The saved website crawl found a canonical element with an invalid destination.",
    action: "Correct the canonical URL and validate it in the published HTML.",
  },
  H1_COUNT: {
    title: "Review the primary heading",
    description:
      "The saved website crawl found an unexpected number of H1 elements.",
    action:
      "Review the visible heading hierarchy and make the primary heading clear to readers.",
  },
  IMAGE_ALT_MISSING: {
    title: "Missing image alt attributes",
    description:
      "The saved website crawl found image elements without an alt attribute.",
    action:
      "Supply appropriate alternative text for informative images and empty alt attributes for decorative images.",
  },
  STRUCTURED_DATA_INVALID: {
    title: "Invalid structured data",
    description:
      "The saved website crawl detected invalid JSON-LD markup in the fetched HTML.",
    action:
      "Correct the markup and validate it against the applicable structured data schema.",
  },
  HTTPS_ABSENT: {
    title: "Site registered over HTTP",
    description:
      "The saved crawl used the registered site URL with the HTTP scheme.",
    action:
      "Confirm HTTPS availability and use the HTTPS URL when the site supports it.",
  },
} as const;

function crawlAction(code: string) {
  return Object.hasOwn(crawlActions, code)
    ? crawlActions[code as keyof typeof crawlActions]
    : undefined;
}

function fromCrawl(add: Add, input: SeoRecommendationAnalysis) {
  for (const finding of input.auditFindings ?? []) {
    if (finding.severity === "info") continue;
    const rule = crawlAction(finding.code);
    const observed = sourceTime(finding.observedAt);
    const url = seoPageUrl(finding.url, input.websiteUrl);
    if (!rule || !observed.sourceObservedAt || !url) continue;
    const rawTarget = finding.evidence.target ?? finding.evidence.sameAs;
    const target =
      typeof rawTarget === "string"
        ? seoPageUrl(rawTarget, input.websiteUrl)
        : null;
    const status = finding.evidence.status;
    if (
      finding.code === "BROKEN_INTERNAL_LINK" &&
      (!target || (status !== 404 && status !== 410))
    )
      continue;
    if (
      finding.code === "PAGE_HTTP_STATUS" &&
      (typeof status !== "number" ||
        !Number.isInteger(status) ||
        status < 400 ||
        status > 599)
    )
      continue;
    const facts = {
      auditRunId: finding.auditRunId,
      findingCode: finding.code,
      ...(target ? { target } : {}),
      ...Object.fromEntries(
        Object.entries(finding.evidence).filter(
          ([key, value]) =>
            ["status", "hops", "count", "countAtLeast", "total"].includes(
              key,
            ) &&
            typeof value === "number" &&
            Number.isFinite(value),
        ),
      ),
    };
    add(
      "crawl_issue",
      JSON.stringify([finding.code, url, target]),
      {
        url,
        category: "technical",
        source: "crawl",
        confidence: "high",
        priority: finding.severity === "error" ? "high" : "medium",
        message: rule.action,
      },
      { ...observed, facts },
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
function inventoryOpportunities(
  add: Add,
  input: SeoRecommendationAnalysis,
  pages: ReadonlyMap<string, MetricRow>,
  cfg: Thresholds,
) {
  const valid = (input.inventory ?? []).filter((item) =>
    seoPageUrl(item.url, input.websiteUrl),
  );
  const crawl = valid.filter((item) => item.crawled && item.httpStatus === 200);
  const incoming = new Set(
    crawl.flatMap((item) =>
      item.internalLinks.filter((url) => url !== item.url),
    ),
  );

  for (const item of valid) {
    const quality = {
      url: item.url,
      category: "content",
      source: "content_inventory",
    } as const;
    const observed = sourceTime(item.observedAt);
    const metric = pages.get(item.url);
    const active =
      !item.noindex &&
      (item.httpStatus === null || item.httpStatus === 200) &&
      (!item.canonicalUrl || item.canonicalUrl === item.url);
    if (!active) continue;

    const titleLength = item.title?.trim().length ?? 0;
    const descriptionLength = item.description?.trim().length ?? 0;

    if (
      item.crawled &&
      item.httpStatus === 200 &&
      (titleLength > 70 ||
        descriptionLength > 170 ||
        (titleLength > 0 && titleLength < cfg.minTitleLength) ||
        (descriptionLength > 0 && descriptionLength < cfg.minDescriptionLength))
    )
      add(
        "inventory_metadata_length_review",
        item.url,
        {
          ...quality,
          priority: "low",
          confidence: "medium",
          message:
            "Review the observed title and description for clarity and search intent. Preview the snippet before editing.",
        },
        { ...observed, facts: { titleLength, descriptionLength } },
      );

    if (
      !item.mappedKeywordCount &&
      metric &&
      (metric.impressions ?? 0) >= cfg.minImpressions
    )
      add(
        "inventory_keyword_mapping_gap",
        item.url,
        {
          ...quality,
          priority: "medium",
          confidence: "low",
          message:
            "This observed landing page has search demand and no saved strategic keyword assignment. Review its intent and map an appropriate primary keyword.",
        },
        {
          ...observed,
          current: copyMetrics(metric),
          facts: { mappedKeywordCount: 0 },
        },
      );

    if (
      crawl.length >= 3 &&
      item.crawled &&
      item.httpStatus === 200 &&
      item.mappedKeywordCount > 0 &&
      item.url !== input.websiteUrl &&
      !incoming.has(item.url)
    )
      add(
        "inventory_internal_link_opportunity",
        item.url,
        {
          ...quality,
          priority: "low",
          confidence: "low",
          message:
            "The sampled crawl did not observe a link to this mapped page. Review relevant internal linking opportunities.",
        },
        {
          ...observed,
          facts: {
            sampledPages: crawl.length,
            mappedKeywordCount: item.mappedKeywordCount,
          },
        },
      );

    const pageLanguage = item.language?.split("-")[0];
    const selfAlternates = item.hreflang.filter(
      ({ url, language }) => url === item.url && language !== "x-default",
    );
    if (
      pageLanguage &&
      selfAlternates.length &&
      !selfAlternates.some(
        ({ language }) => language.split("-")[0] === pageLanguage,
      )
    )
      add(
        "inventory_hreflang_language_review",
        item.url,
        {
          ...quality,
          priority: "medium",
          confidence: "medium",
          message:
            "Review the HTML language and self-referencing hreflang together. The saved crawl observed different language codes.",
        },
        {
          ...observed,
          facts: {
            pageLanguage,
            hreflang: selfAlternates.map(({ language }) => language),
          },
        },
      );

    const ageDays = item.lastPublishedAt
      ? Math.floor(
          (Date.parse(input.period.endDate) -
            Date.parse(item.lastPublishedAt)) /
            DAY_MS,
        )
      : null;
    if (
      ageDays !== null &&
      ageDays >= cfg.minContentAgeDays &&
      metric &&
      (metric.impressions ?? 0) >= cfg.minImpressions &&
      (metric.position ?? 0) > 20
    )
      add(
        "inventory_content_review",
        item.url,
        {
          ...quality,
          priority: "low",
          confidence: "low",
          message:
            "Review whether this older published page still meets the search intent. The observed impression count and average position support a review.",
        },
        { ...observed, current: copyMetrics(metric), facts: { ageDays } },
      );
  }
  for (const variation of input.inventoryLandingVariations ?? []) {
    const pages = variation.pages.filter(
      ({ url, appearances }) =>
        appearances >= 2 && seoPageUrl(url, input.websiteUrl),
    );
    if (pages.length < 2) continue;
    add(
      "inventory_landing_page_variation_review",
      JSON.stringify([variation.trackingId, variation.contextKey]),
      {
        url: pages[0]!.url,
        category: "performance",
        source: "content_inventory",
        priority: "low",
        confidence: "low",
        message:
          "Several owned landing pages appeared repeatedly in the same tracked search context. Review the intended page and the current mappings before making any change.",
      },
      {
        ...sourceTime(variation.observedAt),
        facts: {
          trackingId: variation.trackingId,
          observations: variation.observations,
          observedPages: pages.slice(0, 5).map(({ url }) => url),
          appearances: pages.slice(0, 5).map(({ appearances }) => appearances),
        },
      },
    );
  }
  for (const keyword of input.inventoryKeywordGaps ?? []) {
    add(
      "inventory_content_gap",
      keyword.id,
      {
        url: null,
        category: "content",
        source: "content_inventory",
        priority: "medium",
        confidence: keyword.observedSearchVolume === null ? "low" : "medium",
        message:
          "A high-priority owned keyword lacks a mapped landing page. Check existing pages for suitable coverage before planning new content.",
      },
      {
        ...sourceTime(keyword.observedAt),
        facts: {
          strategyKeywordId: keyword.id,
          country: keyword.country,
          language: keyword.language,
          businessRelevance: keyword.businessRelevance,
          observedSearchVolume: keyword.observedSearchVolume,
        },
      },
    );
  }
}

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
  fromCrawl(add, input);
  cmsContent(add, input, pages, thresholds, previous);
  keywordOpportunities(add, input, keywords, thresholds);
  inventoryOpportunities(add, input, pages, thresholds);
  return [...drafts.values()].sort(
    (a, b) =>
      seoRecommendationPriorities.indexOf(a.priority) -
        seoRecommendationPriorities.indexOf(b.priority) ||
      a.key.localeCompare(b.key, "en"),
  );
}

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 2,
});
const recommendationDisplayEvidence = z.object({
  rule: z.string(),
  current: z
    .object({
      impressions: z.number().nullish(),
      ctr: z.number().nullish(),
      clicks: z.number().nullish(),
      position: z.number().nullish(),
    })
    .nullish(),
  previous: z
    .object({ clicks: z.number().nullish(), position: z.number().nullish() })
    .nullish(),
  facts: z.record(z.string(), z.unknown()).optional(),
});

/** Enrich both new and existing records without modifying persisted evidence or rule identity. */
export function describeSeoRecommendation(row: {
  message: string;
  evidence: unknown;
  source: string;
}): { title: string; description: string; action: string } {
  const evidence = recommendationDisplayEvidence.safeParse(row.evidence).data;
  const { rule, current, previous, facts } = evidence ?? {};
  const inventoryTitles: Record<string, string> = {
    inventory_metadata_length_review: "Review title and description",
    inventory_keyword_mapping_gap: "Review keyword mapping",
    inventory_internal_link_opportunity: "Review internal links",
    inventory_hreflang_language_review: "Review hreflang language",
    inventory_content_review: "Review older content",
    inventory_landing_page_variation_review: "Review ranking landing pages",
    inventory_content_gap: "Review landing page coverage",
  };
  if (rule && inventoryTitles[rule])
    return {
      title: inventoryTitles[rule],
      description: row.message,
      action: row.message,
    };
  const action = row.message;
  const observedCtr =
    current?.impressions != null && current.ctr != null
      ? `The measured CTR was ${percent.format(current.ctr)} across ${count.format(current.impressions)} impressions.`
      : "The stored Search Console result met the configured low-CTR rule.";
  const position =
    previous?.position != null && current?.position != null
      ? `Average position moved from ${count.format(previous.position)} to ${count.format(current.position)} across the compared periods.`
      : "The saved Search Console comparison met the configured ranking-loss rule.";
  const clicks =
    previous?.clicks != null && current?.clicks != null
      ? `Measured clicks moved from ${count.format(previous.clicks)} to ${count.format(current.clicks)} across the compared periods.`
      : "The saved Search Console comparison met the configured click-change rule.";
  const view = (title: string, description: string) => ({
    title,
    description,
    action,
  });
  switch (rule) {
    case "quick_win_keyword":
      return view(
        "Keyword ranking opportunity",
        current?.position != null
          ? `The keyword's observed average position was ${count.format(current.position)}.`
          : "The saved keyword average position met the configured ranking opportunity rule.",
      );
    case "high_impressions_low_ctr":
      return view("High impressions with low click-through rate", observedCtr);
    case "underperforming_landing_page":
      return view("Landing page with low click-through rate", observedCtr);
    case "page_ranking_loss":
      return view("Landing page ranking loss", position);
    case "keyword_ranking_loss":
      return view("Keyword ranking loss", position);
    case "page_click_loss":
      return view("Landing page organic click loss", clicks);
    case "keyword_click_loss":
      return view("Keyword organic click loss", clicks);
    case "growing_query":
      return view("Growing search query", clicks);
    case "cannibalization_hypothesis":
      return view(
        "Potential overlap between ranking pages",
        "Several observed URLs earned search impressions for the same query.",
      );
    case "indexing_problem":
      return view(
        "Google URL Inspection indexing issue",
        "The saved Google inspection reported an indexing failure or a blocking directive for this URL.",
      );
    case "canonical_mismatch":
      return view(
        "Different Google and declared canonical URLs",
        "The canonical selected by Google differed from the declared canonical in the saved inspection.",
      );
    case "sitemap_errors":
      return view(
        "Search Console sitemap processing issue",
        "The saved Search Console sitemap status reported processing errors or warnings.",
      );
    case "cms_metadata_review":
      return view(
        "Published CMS metadata needs review",
        "The saved SEO title or meta description fell below the configured minimum length.",
      );
    case "content_refresh_hypothesis":
      return view("Possible content refresh opportunity", clicks);
    case "new_blog_topic_hypothesis":
      return view(
        "Possible new article topic",
        "The query earned measured impressions and lacked a matching article in the reviewed published CMS entries.",
      );
    case "internal_link_hypothesis":
      return view(
        "Possible related internal links",
        "Published CMS entries shared title terms and may cover related topics.",
      );
    case "crawl_issue": {
      const finding =
        row.source === "crawl" && typeof facts?.findingCode === "string"
          ? crawlAction(facts.findingCode)
          : undefined;
      if (finding) return view(finding.title, finding.description);
      break;
    }
  }
  return view(
    "SEO recommendation",
    "The stored evidence contains the measurements or observations for this recommendation.",
  );
}
