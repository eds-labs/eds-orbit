import { describe, expect, it } from "vitest";
import {
  describeSeoRecommendation,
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
    expect(isSeoLowCtr({ impressions: 100, ctr: -1 })).toBe(false);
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

  it.each([
    [3.99, false],
    [4, true],
    [20, true],
    [20.01, false],
  ])(
    "checks measured keyword position %s against the inclusive quick-win range",
    (position, expected) => {
      const result = runSeoRecommendationRules({
        websiteUrl,
        period,
        persistKeywords: true,
        keywords: [{ key: "weekly planning", ...metric(20, 200, position) }],
      });
      expect(
        result.some((draft) => draft.evidence.rule === "quick_win_keyword"),
      ).toBe(expected);
    },
  );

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

  it("returns no findings without substantive observations and uses measured zeros only", () => {
    const input = { period, websiteUrl, persistKeywords: true };
    expect(runSeoRecommendationRules(input)).toEqual([]);
    expect(
      runSeoRecommendationRules({
        ...input,
        comparisonPeriod,
        pages: [
          {
            key: page,
            clicks: null,
            impressions: null,
            ctr: null,
            position: null,
            comparison: metric(40, 600, 7),
          },
        ],
        inspections: [
          { url: page, verdict: "NEUTRAL", indexingState: "INDEXING_ALLOWED" },
        ],
        sitemaps: [
          { path: websiteUrl + "sitemap.xml", errors: 0, warnings: 0 },
        ],
      }),
    ).toEqual([]);
    const measured = runSeoRecommendationRules({
      ...input,
      comparisonPeriod,
      pages: [
        { key: page, ...metric(0, 600, 7), comparison: metric(40, 600, 7) },
      ],
    });
    expect(
      measured.find((draft) => draft.evidence.rule === "page_click_loss")
        ?.evidence,
    ).toMatchObject({
      current: { clicks: 0 },
      previous: { clicks: 40 },
      comparisonPeriod,
    });
  });

  it("presents saved facts and the existing action without copying keywords into the prose", () => {
    const recommendations = new Map(
      runSeoRecommendationRules(seoFacts).map((draft) => [
        draft.evidence.rule,
        draft,
      ]),
    );
    const lost = recommendations.get("keyword_click_loss")!;
    expect(describeSeoRecommendation(lost)).toMatchObject({
      title: "Keyword organic click loss",
      description:
        "Measured clicks moved from 50 to 10 across the compared periods.",
      action: lost.message,
    });
    expect(JSON.stringify(describeSeoRecommendation(lost))).not.toContain(
      "planning guide",
    );
    expect(
      describeSeoRecommendation(recommendations.get("keyword_ranking_loss")!)
        .description,
    ).toContain("from 4 to 11");
    expect(
      describeSeoRecommendation(
        recommendations.get("high_impressions_low_ctr")!,
      ).description,
    ).toContain("1% across 1,000 impressions");
    expect(
      describeSeoRecommendation(
        recommendations.get("new_blog_topic_hypothesis")!,
      ).title,
    ).toBe("Possible new article topic");
    expect(
      describeSeoRecommendation(recommendations.get("indexing_problem")!).title,
    ).toBe("Google URL Inspection indexing issue");
    expect(
      describeSeoRecommendation({
        source: "search_console",
        message: "Review the URL.",
        evidence: null,
      }),
    ).toMatchObject({ title: "SEO recommendation", action: "Review the URL." });
  });

  it("converts verified saved audit evidence without importing unrelated or inconclusive findings", () => {
    const base = {
      auditRunId: "saved-audit",
      observedAt: "2026-11-04T04:00:00Z",
      code: "BROKEN_INTERNAL_LINK",
      severity: "error" as const,
      url: page,
      evidence: {
        status: 404,
        target: otherPage,
        rawHtml: "ignored raw content",
      },
    };
    const input = { period, websiteUrl, persistKeywords: false };
    const [draft] = runSeoRecommendationRules({
      ...input,
      auditFindings: [
        base,
        { ...base, evidence: { target: otherPage } },
        { ...base, url: "https://unrelated.example/" },
        { ...base, severity: "info" },
        { ...base, code: "FETCH_UNAVAILABLE" },
      ],
    });
    expect(draft).toMatchObject({
      priority: "high",
      source: "crawl",
      category: "technical",
      url: page,
      evidence: {
        rule: "crawl_issue",
        sourceObservedAt: "2026-11-04T04:00:00.000Z",
        facts: {
          auditRunId: "saved-audit",
          findingCode: "BROKEN_INTERNAL_LINK",
          status: 404,
          target: otherPage,
        },
      },
    });
    expect(draft.evidence.facts).not.toHaveProperty("rawHtml");
    expect(describeSeoRecommendation(draft).title).toBe("Broken internal link");
    const [repeat] = runSeoRecommendationRules({
      ...input,
      auditFindings: [
        {
          ...base,
          auditRunId: "new-audit",
          observedAt: "2026-11-05T04:00:00Z",
        },
      ],
    });
    expect(repeat.key).toBe(draft.key);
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
