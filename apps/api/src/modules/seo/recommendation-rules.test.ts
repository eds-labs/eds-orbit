import { describe, expect, it } from "vitest";
import {
  isSeoLowCtr,
  runSeoRecommendationRules,
  seoPageUrl,
  type SeoRecommendationAnalysis,
} from "./recommendation-rules.ts";
import { shouldReopenSeoRecommendation } from "./recommendation-store.ts";

const websiteUrl = "https://orbit.example/learn/";
const page = websiteUrl + "guide/";
const otherPage = websiteUrl + "tutorial/";
const topicPage = websiteUrl + "suggestions/";
const period = { startDate: "2026-10-08", endDate: "2026-11-04" };
const comparisonPeriod = { startDate: "2026-09-10", endDate: "2026-10-07" };
const metric = (clicks: number, impressions: number, position: number) => ({
  clicks,
  impressions,
  ctr: clicks / impressions,
  position,
});
const seoFacts: SeoRecommendationAnalysis = {
  period,
  comparisonPeriod,
  websiteUrl,
  persistKeywords: true,
  pages: [
    { key: page, ...metric(10, 1_000, 11), comparison: metric(50, 1_000, 4) },
  ],
  keywords: [
    {
      key: "planning guide",
      ...metric(10, 1_000, 11),
      comparison: metric(50, 1_000, 4),
    },
    {
      key: "editing calendar",
      ...metric(40, 800, 14),
      comparison: metric(25, 500, 15),
    },
    { key: "new weekly review", ...metric(30, 400, 21) },
  ],
  queryPages: [
    { query: "planning guide", page, impressions: 500 },
    { query: "planning guide", page: otherPage, impressions: 200 },
    { query: "new weekly review", page: topicPage, impressions: 300 },
  ],
  inspections: [
    {
      url: page,
      verdict: "FAIL",
      indexingState: "BLOCKED_BY_META_TAG",
      googleCanonical: otherPage,
      userCanonical: page,
    },
  ],
  sitemaps: [{ path: websiteUrl + "sitemap.xml", errors: 2 }],
  content: [
    {
      entryId: "1",
      siteId: "site",
      url: page,
      title: "Planning guide basics",
      locale: "en",
      revision: 2,
      lastPublishedAt: "2026-01-01T00:00:00.000Z",
      metaTitle: "Guide",
      metaDescription: null,
    },
    {
      entryId: "2",
      siteId: "site",
      url: otherPage,
      title: "Planning guide tutorial",
      locale: "en",
      revision: 1,
      lastPublishedAt: "2026-09-01T00:00:00.000Z",
      metaTitle: "A long and descriptive title for the tutorial",
      metaDescription:
        "A description long enough to meet the SEO guideline for the draft and published revision.",
    },
  ],
};

describe("rule-based SEO recommendations", () => {
  it("separates measured evidence from content and cannibalization hypotheses", () => {
    const result = runSeoRecommendationRules(seoFacts);
    expect(new Set(result.map((draft) => draft.evidence.rule))).toEqual(
      new Set([
        "quick_win_keyword",
        "high_impressions_low_ctr",
        "keyword_ranking_loss",
        "keyword_click_loss",
        "growing_query",
        "underperforming_landing_page",
        "page_ranking_loss",
        "page_click_loss",
        "cannibalization_hypothesis",
        "indexing_problem",
        "canonical_mismatch",
        "sitemap_errors",
        "content_refresh_hypothesis",
        "new_blog_topic_hypothesis",
        "cms_metadata_review",
        "internal_link_hypothesis",
      ]),
    );
    for (const draft of result.filter((candidate) =>
      candidate.evidence.rule.endsWith("_hypothesis"),
    ))
      expect(draft.confidence).toBe("low");
    expect(
      result.find(
        (draft) => draft.evidence.rule === "cannibalization_hypothesis",
      )?.evidence.facts,
    ).toMatchObject({
      observedPages: [page, otherPage],
      pageImpressions: [500, 200],
    });
  });

  it("shares the existing low CTR defaults and accepts project thresholds", () => {
    expect(isSeoLowCtr({ impressions: 100, ctr: 0.019 })).toBe(true);
    expect(isSeoLowCtr({ impressions: 100, ctr: 0.02 })).toBe(false);
    expect(isSeoLowCtr({ impressions: null, ctr: 0 })).toBe(false);
    const result = runSeoRecommendationRules({
      ...seoFacts,
      thresholds: { minImpressions: 1_001 },
    });
    expect(result.some((draft) => draft.category === "performance")).toBe(
      false,
    );
    expect(
      result.some((draft) => draft.evidence.rule === "cms_metadata_review"),
    ).toBe(true);
  });

  it("omits all query evidence and query identities with persistence disabled", () => {
    const result = runSeoRecommendationRules({
      ...seoFacts,
      persistKeywords: false,
    });
    expect(
      result.some(
        (draft) => draft.evidence.rule === "underperforming_landing_page",
      ),
    ).toBe(true);
    expect(result.every((draft) => !draft.evidence.keyword)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("new weekly review");
    expect(
      result.some(
        (draft) => draft.evidence.rule === "internal_link_hypothesis",
      ),
    ).toBe(true);
  });

  it("does not infer a loss from missing rows, a mismatched window or unobserved competing pages", () => {
    const result = runSeoRecommendationRules({
      ...seoFacts,
      comparisonPeriod: { startDate: "2026-10-06", endDate: "2026-10-07" },
      keywords: seoFacts.keywords?.map((row) => ({ ...row, comparison: null })),
      queryPages: [],
    });
    expect(
      result.some((draft) =>
        /loss|cannibalization|growing_query/.test(draft.evidence.rule),
      ),
    ).toBe(false);
  });

  it("keeps rule-resource identities stable when metrics or thresholds change", () => {
    const first = runSeoRecommendationRules(seoFacts);
    const second = runSeoRecommendationRules({
      ...seoFacts,
      thresholds: { minImpressions: 150 },
      pages: [
        { key: page, ...metric(9, 900, 12), comparison: metric(55, 1_100, 3) },
      ],
    });
    const key = (list: typeof first) =>
      list.find((draft) => draft.evidence.rule === "page_ranking_loss")?.key;
    expect(key(first)).toBeDefined();
    expect(key(second)).toBe(key(first));
  });

  it("excludes other origins, partial filesystem-style paths and parametrized URLs", () => {
    expect(seoPageUrl(page, websiteUrl)).toBe(page);
    expect(
      seoPageUrl("https://orbit.example/learning/", websiteUrl),
    ).toBeNull();
    expect(
      seoPageUrl("https://unrelated.example/learn/", websiteUrl),
    ).toBeNull();
    expect(seoPageUrl(page + "?visitor=sample", websiteUrl)).toBeNull();
    expect(seoPageUrl(page + "#fragment", websiteUrl)).toBeNull();
  });

  it("reopens only resolved issues with qualifying new evidence after the resolution", () => {
    const prior = {
      status: "resolved",
      endDate: period.endDate,
      lastDetectedAt: new Date("2026-11-05T12:00:00Z"),
      statusChangedAt: new Date("2026-11-06T12:00:00Z"),
      evidence: { clickLoss: 20 },
    };
    const after = new Date("2026-11-07T12:00:00Z");
    const unchanged = { endDate: prior.endDate, evidence: prior.evidence };
    const newWindow = { ...unchanged, endDate: "2026-11-06" };
    expect(shouldReopenSeoRecommendation(prior, unchanged, after)).toBe(false);
    expect(
      shouldReopenSeoRecommendation(
        prior,
        newWindow,
        new Date("2026-11-06T01:00:00Z"),
      ),
    ).toBe(false);
    expect(
      shouldReopenSeoRecommendation(
        { ...prior, status: "dismissed" },
        newWindow,
        after,
      ),
    ).toBe(false);
    expect(shouldReopenSeoRecommendation(prior, newWindow, after)).toBe(true);
  });
  it("does not reopen a technical recommendation when the next analysis reuses old evidence", () => {
    const previous = {
      status: "resolved",
      endDate: period.endDate,
      lastDetectedAt: new Date("2026-11-05T12:00:00Z"),
      statusChangedAt: new Date("2026-11-06T12:00:00Z"),
      evidence: {
        sourceObservedAt: "2026-11-04T12:00:00Z",
        facts: { errors: 1 },
      },
    };
    const detected = {
      endDate: "2026-11-07",
      source: "google_sitemaps",
      evidence: previous.evidence,
    };
    const observedAt = new Date("2026-11-08T12:00:00Z");
    expect(shouldReopenSeoRecommendation(previous, detected, observedAt)).toBe(
      false,
    );
    expect(
      shouldReopenSeoRecommendation(
        previous,
        {
          ...detected,
          evidence: {
            ...previous.evidence,
            sourceObservedAt: "2026-11-07T12:00:00Z",
          },
        },
        observedAt,
      ),
    ).toBe(true);
  });
});
