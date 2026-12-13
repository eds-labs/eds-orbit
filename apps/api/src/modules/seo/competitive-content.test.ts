import { describe, expect, it, vi } from "vitest";
import { runSeoAudit } from "./audit-engine.ts";
import type { AuditResponse } from "./audit-transport.ts";
import { observedLandingVariations } from "./competitive-content-recommendations.ts";
import { inferClusterSuggestions } from "./competitive-content-clusters.ts";
import {
  runSeoRecommendationRules,
  type SeoInventoryRecommendationPage,
} from "./recommendation-rules.ts";

const website = "https://example.org/";
const observedAt = "2026-12-10T09:00:00Z";
const now = Date.parse("2026-12-11T09:00:00Z");
const baseKeyword = {
  country: "DE",
  language: "de",
  clusterId: null,
  intent: null,
  opportunityScore: null,
  landingPages: [],
};
const serpFixture = (
  keyword: string,
  device = "desktop",
  time = observedAt,
) => ({
  provider: "dataforseo",
  result: {
    kind: "serp",
    keyword,
    country: "DE",
    language: "de",
    engine: "google",
    location: 2276,
    device,
    depth: 10,
    observedAt: time,
    results: ["a.example/x", "b.example/y", "c.example/z"].map(
      (url, index) => ({ url: "https://" + url, organicPosition: index + 1 }),
    ),
  },
});

describe("SEO competitive content evidence", () => {
  it("collects in-scope fetched pages, redirects and sitemap membership through the existing guarded crawl", async () => {
    const response = (
      body: string,
      details: Partial<AuditResponse> = {},
    ): AuditResponse => ({
      status: 200,
      contentType: "text/html",
      body,
      location: null,
      robotsHeaders: [],
      ...details,
    });
    const fetched = vi.fn(async (url: URL) => {
      expect(url.origin).toBe(website.slice(0, -1));
      if (url.pathname === "/robots.txt")
        return response("User-agent: *\nDisallow: /hidden", {
          contentType: "text/plain",
        });
      if (url.pathname === "/sitemap.xml")
        return response(
          "<urlset><url><loc>https://example.org/article</loc></url><url><loc>https://example.org/hidden</loc></url></urlset>",
          { contentType: "application/xml" },
        );
      if (url.pathname === "/")
        return response('<a href="/old">Old</a><a href="/hidden">Hidden</a>');
      if (url.pathname === "/old")
        return response("", { status: 301, location: "/article" });
      if (url.pathname === "/article")
        return response(
          '<html lang="de-DE"><head><title>Leitfaden</title><meta name="description" content="Ein kurzer Überblick"><meta property="og:type" content="article"><link rel="canonical" href="/article"><link rel="alternate" hreflang="en" href="https://english.example.org/guide"></head><body><main><h1>Ein Leitfaden</h1><h2>Ein <em>Abschnitt</em></h2><a href="/old">Old</a></main></body></html>',
        );
      return response("", { status: 404 });
    });
    const result = await runSeoAudit(
      { websiteUrl: website, blockedHosts: [] },
      { fetch: fetched },
    );
    expect(result.inventory.sitemapUrls).toEqual([
      website + "article",
      website + "hidden",
    ]);
    expect(result.inventory.pages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: website + "old",
          httpStatus: 301,
          redirectUrl: website + "article",
        }),
        expect.objectContaining({
          url: website + "article",
          httpStatus: 200,
          canonicalUrl: website + "article",
          language: "de-de",
          pageType: "article",
          title: "Leitfaden",
          description: "Ein kurzer Überblick",
          headings: [
            { level: 1, text: "Ein Leitfaden" },
            { level: 2, text: "Ein Abschnitt" },
          ],
          internalLinks: [website + "old"],
          hreflang: [{ language: "en", url: null }],
        }),
      ]),
    );
    expect(fetched.mock.calls.map(([url]) => url.pathname)).not.toContain(
      "/hidden",
    );
    expect(result.inventory.pages.map(({ url }) => url)).not.toContain(
      website + "hidden",
    );
    expect(result.inventory.pages.map(({ url }) => url)).not.toContain(
      website + "sitemap.xml",
    );
  });

  it("groups same-market terms and exposes the basis for its result", () => {
    const rows = [
      {
        ...baseKeyword,
        id: "a",
        keyword: "Familien Kalender",
        clusterId: "existing",
        opportunityScore: 60,
      },
      {
        ...baseKeyword,
        id: "b",
        keyword: "Familien Kalender App",
        opportunityScore: 80,
      },
      { ...baseKeyword, id: "c", keyword: "Familien Kalender", country: "AT" },
    ];
    const [result] = inferClusterSuggestions(rows, website, [], now);
    expect(result).toMatchObject({
      keywordIds: ["b"],
      suggestedClusterId: "existing",
      method: "local_signals_v1",
      potential: { observedKeywords: 2, averageScore: 70 },
      missingLandingPage: true,
      signals: [
        {
          kind: "shared_terms",
          score: 0.67,
          details: ["familien", "kalender"],
        },
      ],
    });
    expect(result?.keywords.some(({ id }) => id === "c")).toBe(false);
  });

  it("uses only recent SERPs with equal provider context and returns counts rather than raw organic URLs", () => {
    const rows = [
      { ...baseKeyword, id: "a", keyword: "Taschenplaner" },
      { ...baseKeyword, id: "b", keyword: "Kalenderheft" },
    ];
    expect(
      inferClusterSuggestions(
        rows,
        website,
        [serpFixture("Taschenplaner"), serpFixture("Kalenderheft", "mobile")],
        now,
      ),
    ).toEqual([]);
    expect(
      inferClusterSuggestions(
        rows,
        website,
        [
          serpFixture("Taschenplaner"),
          serpFixture("Kalenderheft", "desktop", "2026-12-01T09:00:00Z"),
        ],
        now,
      ),
    ).toEqual([]);
    expect(
      inferClusterSuggestions(
        rows,
        website,
        [serpFixture("Taschenplaner"), serpFixture("Kalenderheft")],
        now,
      )[0]?.signals,
    ).toEqual([{ kind: "serp_overlap", score: 1, details: ["3"] }]);
  });

  it("treats repeated alternate landing pages under one context as review evidence", () => {
    const observations = [1, 2, 3, 4].map((days, index) => ({
      trackingId: "tracked",
      contextKey: "stable-context",
      observedAt: new Date(now - days * 86_400_000),
      position: 11,
      url: index % 2 ? website + "second" : website + "first",
    }));
    expect(
      observedLandingVariations(observations.slice(0, 2), website, now),
    ).toEqual([]);
    expect(
      observedLandingVariations(
        observations.map((observation, index) => ({
          ...observation,
          contextKey: index % 2 ? "another-context" : "stable-context",
        })),
        website,
        now,
      ),
    ).toEqual([]);
    expect(
      runSeoRecommendationRules({
        websiteUrl: website,
        persistKeywords: false,
        period: { startDate: "2026-11-15", endDate: "2026-12-10" },
        inventoryLandingVariations: observedLandingVariations(
          observations,
          website,
          now,
        ),
      }),
    ).toEqual([
      expect.objectContaining({
        priority: "low",
        confidence: "low",
        evidence: expect.objectContaining({
          rule: "inventory_landing_page_variation_review",
          facts: expect.objectContaining({
            appearances: [2, 2],
            observations: 4,
          }),
        }),
      }),
    ]);
  });

  it("adds bounded mapping and internal-link recommendations with honest evidence", () => {
    const page = (
      suffix: string,
      extra: Partial<SeoInventoryRecommendationPage> = {},
    ): SeoInventoryRecommendationPage => ({
      url: website + suffix,
      crawled: true,
      httpStatus: 200,
      canonicalUrl: null,
      title: null,
      description: null,
      language: null,
      hreflang: [],
      internalLinks: [],
      mappedKeywordCount: 0,
      lastPublishedAt: null,
      observedAt,
      ...extra,
    });
    const results = runSeoRecommendationRules({
      websiteUrl: website,
      persistKeywords: false,
      period: { startDate: "2026-11-15", endDate: "2026-12-10" },
      pages: [
        {
          key: website + "unmapped",
          clicks: 1,
          impressions: 140,
          ctr: 0.007,
          position: 24,
        },
      ],
      inventory: [
        page("mapped", { mappedKeywordCount: 2, title: "Too short" }),
        page("unmapped"),
        page("other", { mappedKeywordCount: 1, noindex: true }),
      ],
      inventoryKeywordGaps: [
        {
          id: "strategic-keyword",
          country: "DE",
          language: "de",
          businessRelevance: 5,
          observedAt,
          observedSearchVolume: 0,
        },
      ],
    });
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: website + "mapped",
          source: "content_inventory",
          confidence: "low",
          evidence: expect.objectContaining({
            rule: "inventory_internal_link_opportunity",
            facts: { sampledPages: 3, mappedKeywordCount: 2 },
          }),
        }),
        expect.objectContaining({
          url: website + "unmapped",
          evidence: expect.objectContaining({
            rule: "inventory_keyword_mapping_gap",
          }),
        }),
        expect.objectContaining({
          evidence: expect.objectContaining({
            rule: "inventory_content_gap",
            facts: expect.objectContaining({ observedSearchVolume: 0 }),
          }),
        }),
      ]),
    );
    expect(results.some((item) => item.url === website + "other")).toBe(false);
  });
});
