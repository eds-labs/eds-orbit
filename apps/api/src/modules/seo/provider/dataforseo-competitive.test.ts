import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DATAFORSEO,
  DATAFORSEO_COMPETITIVE_PRICING_VERSION,
  SeoKeywordProviderError,
  seoCompetitiveProvider,
  type SeoCompetitorInput,
  type SeoSerpInput,
} from "./index.ts";

const provider = seoCompetitiveProvider(DATAFORSEO)!;
const credentials = { login: "synthetic-project", password: "synthetic-token" };
const taskId = "e55872ee-b33f-4e15-8391-a99efcc47865";
const serp: SeoSerpInput = {
  country: "DE",
  language: "de",
  keyword: "familienplaner",
  engine: "google",
  device: "mobile",
  depth: 20,
  domains: [
    "project.example.org",
    "competitor.example.org",
    "missing.example.org",
  ],
};
const competitor: SeoCompetitorInput = {
  country: "DE",
  language: "de",
  domain: "project.example.org",
  competitor: "competitor.example.org",
  mode: "exclusive",
  limit: 20,
};

function reply(result: unknown, cost = 0.004) {
  return {
    status_code: 20000,
    cost,
    tasks: [{ status_code: 20000, id: taskId, result: [result] }],
  };
}

function mockReply(value: unknown, status = 200) {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json(value, { status }));
  vi.stubGlobal("fetch", request);
  return request;
}

function sent(request: ReturnType<typeof mockReply>) {
  return {
    url: request.mock.calls[0]?.[0],
    options: request.mock.calls[0]?.[1],
    body: JSON.parse(request.mock.calls[0]?.[1]?.body as string)?.[0],
  };
}

function organic(rank: number, domain: string, url?: string) {
  return {
    type: "organic",
    rank_group: rank,
    rank_absolute: rank + 3,
    domain,
    url: url ?? "https://" + domain + "/landing",
    raw_provider_field: "must-not-escape",
  };
}

function serpResponse(items: unknown[] = []) {
  return {
    type: "organic",
    keyword: serp.keyword,
    location_code: 2276,
    language_code: "de",
    pages_count: 2,
    datetime: "2026-12-13 13:15:10 +00:00",
    item_types: ["organic", "people_also_ask", "paid"],
    items,
  };
}

function labsResponse(items: unknown[] = []) {
  return {
    se_type: "google",
    location_code: 2276,
    language_code: "de",
    total_count: 81,
    items,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Google SERP DataForSEO contract", () => {
  it("uses the reviewed pricing for bounded, unmodified Live Organic requests", () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    expect(provider.pricingVersion).toBe(
      DATAFORSEO_COMPETITIVE_PRICING_VERSION,
    );
    expect(
      provider.estimateCostMicros("rankTracking", { ...serp, depth: 1 }),
    ).toBe(2_000);
    expect(
      provider.estimateCostMicros("rankTracking", { ...serp, depth: 11 }),
    ).toBe(4_000);
    expect(
      provider.estimateCostMicros("serpAnalysis", { ...serp, depth: 100 }),
    ).toBe(20_000);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { depth: 101 },
    { location: 1006886 },
    { language: "not-a-language" },
    { keyword: "ＳＩＴＥ：example.org" },
    { domains: ["127.0.0.1"] },
  ])(
    "rejects unsupported context and paid search operators before transmission: %j",
    (change) => {
      expect(() =>
        provider.estimateCostMicros("rankTracking", { ...serp, ...change }),
      ).toThrow(SeoKeywordProviderError);
    },
  );

  it("uses the fixed host and distinguishes organic position, physical position and unavailable rank evidence", async () => {
    const request = mockReply(
      reply(
        serpResponse([
          {
            type: "paid",
            rank_absolute: 1,
            domain: "missing.example.org",
            url: "https://missing.example.org/",
          },
          organic(1, "project.example.org.external.example.org"),
          organic(5, "blog.project.example.org"),
          organic(7, "competitor.example.org", "javascript:void(0)"),
          organic(11, "competitor.example.org"),
          organic(21, "missing.example.org"),
          { type: "people_also_ask", rank_absolute: 0 },
        ]),
      ),
    );
    const result = await provider.execute(
      "rankTracking",
      serp,
      credentials,
      "run-id",
    );
    expect(sent(request)).toMatchObject({
      url: "https://api.dataforseo.com/v3/serp/google/organic/live/advanced",
      options: { redirect: "error", method: "POST" },
      body: {
        keyword: "familienplaner",
        location_code: 2276,
        language_code: "de",
        depth: 20,
        device: "mobile",
        os: "android",
        tag: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });
    expect(sent(request).body).not.toHaveProperty("calculate_rectangles");
    expect(sent(request).body).not.toHaveProperty("load_async_ai_overview");
    expect(sent(request).body).not.toHaveProperty(
      "people_also_ask_click_depth",
    );
    expect(result).toMatchObject({
      kind: "serp",
      actualCostMicros: 4_000,
      providerTaskId: taskId,
      observedDepth: 11,
      verifiedDepth: 1,
      pagesFetched: 2,
      sourceUpdatedAt: "2026-12-13T13:15:10.000Z",
      features: ["paid", "people_also_ask"],
      competitionDensity: { organicResults: 4, distinctDomains: 3 },
      rankings: [
        {
          domain: "project.example.org",
          position: 5,
          url: "https://blog.project.example.org/landing",
        },
        { domain: "competitor.example.org", position: 7, url: null },
        { domain: "missing.example.org", position: null, url: null },
      ],
      results: expect.arrayContaining([
        expect.objectContaining({
          type: "organic",
          organicPosition: 5,
          absolutePosition: 8,
        }),
        expect.objectContaining({
          type: "paid",
          organicPosition: null,
          absolutePosition: 1,
        }),
      ]),
    });
    expect(JSON.stringify(result)).not.toContain("must-not-escape");
  });

  it("records the selected city and sends literal percent and plus characters", async () => {
    const request = mockReply(
      reply({
        ...serpResponse(),
        location_code: 1003854,
        keyword: "C++ 100%",
      }),
    );
    expect(
      await provider.execute(
        "serpAnalysis",
        { ...serp, location: 1003854, keyword: "C++ 100%" },
        credentials,
      ),
    ).toMatchObject({
      kind: "serp",
      country: "DE",
      location: 1003854,
      keyword: "C++ 100%",
    });
    expect(sent(request).body).toMatchObject({
      location_code: 1003854,
      keyword: "C%2B%2B 100%25",
    });
  });

  it("rejects conflicting reported markets and devices with the provider's cost evidence", async () => {
    const request = mockReply({
      ...reply({ ...serpResponse(), language_code: "en" }),
    });
    await expect(
      provider.execute("rankTracking", serp, credentials),
    ).rejects.toMatchObject({
      code: "SEO_PROVIDER_INVALID_RESPONSE",
      disposition: "ambiguous",
      actualCostMicros: 4_000,
      providerTaskId: taskId,
    });
    expect(request).toHaveBeenCalledTimes(1);
    const wrongDevice = reply(serpResponse());
    mockReply({
      ...wrongDevice,
      tasks: [{ ...wrongDevice.tasks[0], data: { device: "desktop" } }],
    });
    await expect(
      provider.execute("rankTracking", serp, credentials),
    ).rejects.toMatchObject({
      code: "SEO_PROVIDER_INVALID_RESPONSE",
      actualCostMicros: 4_000,
    });
  });

  it("represents a provider-confirmed empty response without zero positions", async () => {
    mockReply({
      status_code: 20000,
      cost: 0,
      tasks: [{ status_code: 40102, id: taskId, result: null }],
    });
    expect(
      await provider.execute("rankTracking", serp, credentials),
    ).toMatchObject({
      kind: "serp",
      results: [],
      observedDepth: 0,
      verifiedDepth: 0,
      pagesFetched: null,
      rankings: [
        { position: null, url: null },
        { position: null, url: null },
        { position: null, url: null },
      ],
      actualCostMicros: 0,
    });
  });

  it("rejects a receipt that cannot be represented in the shared billing ledger", async () => {
    const request = mockReply(reply(serpResponse(), 2_148));
    await expect(
      provider.execute("rankTracking", serp, credentials),
    ).rejects.toMatchObject({
      code: "SEO_PROVIDER_INVALID_RESPONSE",
      disposition: "ambiguous",
      actualCostMicros: null,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("reports an unconfirmed transmission and makes exactly one HTTP attempt", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("synthetic transport timeout"));
    vi.stubGlobal("fetch", request);
    await expect(
      provider.execute("rankTracking", serp, credentials),
    ).rejects.toMatchObject({
      code: "SEO_PROVIDER_REQUEST_UNCERTAIN",
      disposition: "ambiguous",
      actualCostMicros: null,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("Google Labs DataForSEO competitive contract", () => {
  it("quotes one metered task, rejects mismatched capability inputs and requires a distinct comparison domain", () => {
    expect(
      provider.estimateCostMicros("competitorIntelligence", competitor),
    ).toBe(14_400);
    expect(() =>
      provider.estimateCostMicros("serpAnalysis", competitor),
    ).toThrow(SeoKeywordProviderError);
    expect(() =>
      provider.estimateCostMicros("rankTracking", { ...serp, domains: [] }),
    ).toThrow(SeoKeywordProviderError);
    expect(() =>
      provider.estimateCostMicros("competitorIntelligence", {
        ...competitor,
        competitor: competitor.domain,
      }),
    ).toThrow(SeoKeywordProviderError);
  });

  it("normalizes candidate metrics while keeping unknown and genuine zero separate", async () => {
    const request = mockReply(
      reply(
        labsResponse([
          { domain: "www." + competitor.domain, intersections: 1 },
          {
            domain: "competitor.example.org",
            intersections: 9,
            avg_position: 5,
            full_domain_metrics: {
              organic: { count: 15, etv: 0, pos_1: 0, pos_2_3: 2, pos_4_10: 4 },
            },
          },
          { domain: "www.competitor.example.org", intersections: 123 },
          { domain: "different.example.org", intersections: 0 },
        ]),
        0.01248,
      ),
    );
    const input = {
      ...competitor,
      competitor: null,
      mode: "discover",
    } as const;
    expect(
      await provider.execute("competitorIntelligence", input, credentials),
    ).toMatchObject({
      kind: "competitors",
      mode: "discover",
      totalCount: 81,
      actualCostMicros: 12_480,
      items: [
        {
          domain: "competitor.example.org",
          sharedKeywords: 9,
          rankingKeywords: 15,
          estimatedTraffic: 0,
          averagePosition: 5,
          top3: 2,
          top10: 6,
          top20: null,
          top100: null,
        },
        {
          domain: "different.example.org",
          sharedKeywords: 0,
          rankingKeywords: null,
        },
      ],
    });
    expect(sent(request)).toMatchObject({
      url: "https://api.dataforseo.com/v3/dataforseo_labs/google/competitors_domain/live",
      body: {
        target: competitor.domain,
        item_types: ["organic"],
        include_clickstream_data: false,
      },
    });
  });

  it("queries competitor-only gaps using the provider's direct non-intersection mode", async () => {
    const request = mockReply(
      reply(
        labsResponse([
          {
            keyword_data: {
              keyword: "familienplaner",
              keyword_info: { search_volume: 40 },
            },
            first_domain_serp_element: organic(5, competitor.competitor!),
          },
        ]),
      ),
    );
    expect(
      await provider.execute("competitorIntelligence", competitor, credentials),
    ).toMatchObject({
      kind: "keywords",
      mode: "exclusive",
      items: [
        {
          keyword: "familienplaner",
          searchVolume: 40,
          ownPosition: null,
          competitorPosition: 5,
        },
      ],
    });
    expect(sent(request)).toMatchObject({
      url: "https://api.dataforseo.com/v3/dataforseo_labs/google/domain_intersection/live",
      body: {
        target1: competitor.competitor,
        target2: competitor.domain,
        intersections: false,
      },
    });
  });

  it("preserves both paired ranks and classifies intent from the explicit Labs field", async () => {
    const request = mockReply(
      reply(
        labsResponse([
          {
            keyword_data: {
              keyword: "familienplaner",
              search_intent_info: { main_intent: "commercial" },
            },
            first_domain_serp_element: organic(12, competitor.domain),
            second_domain_serp_element: organic(10, competitor.competitor!),
          },
        ]),
      ),
    );
    expect(
      await provider.execute(
        "competitorIntelligence",
        { ...competitor, mode: "shared" },
        credentials,
      ),
    ).toMatchObject({
      kind: "keywords",
      items: [
        { intent: "commercial", ownPosition: 12, competitorPosition: 10 },
      ],
    });
    expect(sent(request).body).toMatchObject({
      target1: competitor.domain,
      target2: competitor.competitor,
      intersections: true,
    });
  });

  it("normalizes observed competitor URLs and reading times for ranked-keyword samples", async () => {
    const request = mockReply(
      reply(
        labsResponse([
          {
            keyword_data: {
              keyword: "familienplaner",
              keyword_info: { search_volume: 0 },
            },
            ranked_serp_element: {
              last_updated_time: "2026-12-11 13:15:10 +00:00",
              serp_item: organic(2, competitor.competitor!),
            },
          },
        ]),
      ),
    );
    expect(
      await provider.execute(
        "competitorIntelligence",
        { ...competitor, mode: "keywords" },
        credentials,
      ),
    ).toMatchObject({
      kind: "keywords",
      items: [
        {
          searchVolume: 0,
          ownPosition: null,
          competitorPosition: 2,
          competitorUrl: "https://competitor.example.org/landing",
          sourceUpdatedAt: "2026-12-11T13:15:10.000Z",
        },
      ],
    });
    expect(sent(request)).toMatchObject({
      url: "https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live",
      body: { target: competitor.competitor },
    });
  });

  it("keeps legitimate competitor URLs and omits credentials, local addresses and unrelated domains", async () => {
    const request = mockReply(
      reply(
        labsResponse([
          {
            page_address: "https://blog.competitor.example.org/landing",
            metrics: { organic: { etv: 0, count: 1 } },
          },
          {
            page_address: "https://competitor.example.org.foreign.example.org/",
          },
          { page_address: "http://127.0.0.1/" },
          { page_address: "https://user@competitor.example.org/" },
        ]),
      ),
    );
    expect(
      await provider.execute(
        "competitorIntelligence",
        { ...competitor, mode: "pages" },
        credentials,
      ),
    ).toMatchObject({
      kind: "pages",
      items: [
        {
          url: "https://blog.competitor.example.org/landing",
          rankingKeywords: 1,
          estimatedTraffic: 0,
        },
      ],
    });
    expect(sent(request)).toMatchObject({
      url: "https://api.dataforseo.com/v3/dataforseo_labs/google/relevant_pages/live",
      body: {
        target: competitor.competitor,
        include_clickstream_data: false,
        item_types: ["organic"],
      },
    });
  });
});
