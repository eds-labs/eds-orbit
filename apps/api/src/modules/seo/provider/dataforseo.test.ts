import { afterEach, describe, expect, it, vi } from "vitest";
import type { SeoKeywordInput } from "./capabilities.ts";
import { DATAFORSEO, dataForSeoProvider } from "./dataforseo.ts";
import {
  dataForSeoAccountProvider,
  parseDataForSeoCredentials,
} from "./dataforseo-connection.ts";
import { seoConnectionProviders } from "./google-app.ts";
import {
  seoKeywordProvider,
  seoProviderCapabilityRegistry,
} from "./registry.ts";

const credentials = {
  login: "fixture-user.invalid",
  password: "fixture-value",
};
const input: SeoKeywordInput = {
  source: {
    type: "keywords",
    keywords: ["Family Calendar", "Shared Calendar"],
  },
  country: "DE",
  language: "de",
  limit: 3,
};
const taskId = "06201739-8284-0381-0000-dd310797563a";
const responseBody = {
  status_code: 20000,
  cost: 0.01224,
  tasks: [
    {
      id: taskId,
      status_code: 20000,
      cost: 0.01224,
      result: [
        {
          se_type: "google",
          location_code: 2276,
          language_code: "de",
          items: [
            {
              keyword: "familienkalender",
              keyword_info: {
                search_volume: 40,
                cpc: 0,
                competition: 0.6,
                last_updated_time: "2026-11-15 01:10:20 +00:00",
                monthly_searches: [
                  { year: 2026, month: 11, search_volume: 40 },
                  { year: 2026, month: 10, search_volume: null },
                  { year: 2026, month: 9, search_volume: 0 },
                ],
              },
              keyword_properties: { keyword_difficulty: 9 },
              search_intent_info: { main_intent: "informational" },
            },
            { keyword: "familie planen", keyword_info: null },
          ],
        },
      ],
    },
  ],
};

function stubResponse(body: unknown, status = 200) {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => vi.unstubAllGlobals());

describe("SEO provider capability registry", () => {
  it("keeps Google search performance and advertises only implemented DataForSEO capabilities", () => {
    expect(seoProviderCapabilityRegistry).toEqual([
      { id: "google-search-console", capabilities: ["searchPerformance"] },
      {
        id: DATAFORSEO,
        capabilities: [
          "keywordResearch",
          "keywordMetrics",
          "keywordTrends",
          "rankTracking",
          "serpAnalysis",
          "competitorIntelligence",
          "backlinkIntelligence",
          "aiSearchVisibility",
        ],
      },
    ]);
    expect(seoKeywordProvider(DATAFORSEO)).toBe(dataForSeoProvider);
    expect(seoKeywordProvider("google-search-console")).toBeUndefined();
  });
});

describe("DataForSEO project credential descriptor", () => {
  it("uses project-owned vault records and validates without a transport request", () => {
    const request = stubResponse({});
    const descriptor = seoConnectionProviders[dataForSeoAccountProvider];
    expect(descriptor).toMatchObject({
      scopes: ["project"],
      managedByModule: true,
      purposes: ["seo_keyword_research"],
    });
    expect(descriptor.check).toBeUndefined();
    expect(parseDataForSeoCredentials(JSON.stringify(credentials))).toEqual(
      credentials,
    );
    expect(() =>
      descriptor.validateSecret?.(
        JSON.stringify({ login: "missing-password" }),
      ),
    ).toThrow("SEO_PROVIDER_INVALID_CREDENTIALS");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("DataForSEO keyword provider contract", () => {
  it("uses the documented keyword ideas request and bounds the provider charge", async () => {
    const request = stubResponse(responseBody);
    const estimated = dataForSeoProvider.estimateCostMicros(
      "keywordResearch",
      input,
    );
    expect(estimated).toBe(12_360);

    const data = await dataForSeoProvider.execute(
      "keywordResearch",
      input,
      credentials,
      "local-operation-1",
    );
    expect(data).toMatchObject({
      actualCostMicros: 12_240,
      providerTaskId: taskId,
      items: [
        {
          keyword: "familienkalender",
          searchVolume: 40,
          cpcUsd: 0,
          adsCompetition: 0.6,
          organicDifficulty: 9,
          intent: "informational",
          monthlySearchVolumes: [
            { month: "2026-09", searchVolume: 0 },
            { month: "2026-11", searchVolume: 40 },
          ],
          sourceUpdatedAt: "2026-11-15T01:10:20.000Z",
        },
        {
          keyword: "familie planen",
          searchVolume: null,
          cpcUsd: null,
          adsCompetition: null,
          organicDifficulty: null,
          intent: null,
          monthlySearchVolumes: [],
          sourceUpdatedAt: null,
        },
      ],
    });
    const [url, options] = request.mock.calls[0];
    expect(url).toBe(
      "https://api.dataforseo.com/v3/dataforseo_labs/google/keyword_ideas/live",
    );
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Basic ${Buffer.from("fixture-user.invalid:fixture-value").toString("base64")}`,
      },
    });
    expect(JSON.parse(String(options?.body))).toEqual([
      {
        keywords: ["family calendar", "shared calendar"],
        location_code: 2276,
        language_code: "de",
        include_clickstream_data: false,
        limit: 3,
        tag: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    ]);
  });

  it.each([
    [{ type: "domain", domain: "www.example.org" }, "example.org"],
    [
      { type: "url", url: "https://example.org/landing" },
      "https://example.org/landing",
    ],
  ] as const)(
    "reads organic terms for website and page targets",
    async (source, target) => {
      const result = responseBody.tasks[0].result[0];
      const request = stubResponse({
        ...responseBody,
        tasks: [
          {
            ...responseBody.tasks[0],
            result: [
              {
                ...result,
                items: result.items.map((row) => ({ keyword_data: row })),
              },
            ],
          },
        ],
      });
      const data = await dataForSeoProvider.execute(
        "keywordResearch",
        { ...input, source },
        credentials,
      );

      expect(data.items[0].searchVolume).toBe(40);
      const [url, options] = request.mock.calls[0];
      expect(url).toBe(
        "https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live",
      );
      expect(JSON.parse(String(options?.body))).toMatchObject([
        { target, item_types: ["organic"], limit: 3 },
      ]);
    },
  );

  it.each(["keywordMetrics", "keywordTrends"] as const)(
    "uses overview for %s without injecting missing rows",
    async (operation) => {
      const result = responseBody.tasks[0].result[0];
      const request = stubResponse({
        ...responseBody,
        tasks: [
          {
            ...responseBody.tasks[0],
            result: [{ ...result, items: result.items.slice(0, 1) }],
          },
        ],
      });
      const requestInput: SeoKeywordInput = {
        ...input,
        source: {
          type: "keywords",
          keywords: ["Haus mit Hund", "haus mit hund", " Draußen "],
        },
      };
      expect(
        dataForSeoProvider.estimateCostMicros(operation, requestInput),
      ).toBe(12_240);
      const response = await dataForSeoProvider.execute(
        operation,
        requestInput,
        credentials,
      );
      expect(response.items).toHaveLength(1);
      const [url, options] = request.mock.calls[0];
      expect(url).toBe(
        "https://api.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live",
      );
      expect(JSON.parse(String(options?.body))).toMatchObject([
        { keywords: ["haus mit hund", "draußen"] },
      ]);
    },
  );

  it("keeps the newest 60 months from a longer keyword overview history", async () => {
    const monthlySearches = Array.from({ length: 97 }, (_, index) => {
      const date = new Date(Date.UTC(2018, index, 1));
      return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        search_volume: index,
      };
    }).reverse();
    const result = responseBody.tasks[0].result[0];
    const request = stubResponse({
      ...responseBody,
      cost: 0.01212,
      tasks: [
        {
          ...responseBody.tasks[0],
          cost: 0.01212,
          result: [
            {
              ...result,
              items: [
                {
                  keyword: "familienplaner app",
                  keyword_info: {
                    search_volume: 40,
                    monthly_searches: monthlySearches,
                  },
                },
              ],
            },
          ],
        },
      ],
    });

    const response = await dataForSeoProvider.execute(
      "keywordMetrics",
      {
        ...input,
        source: { type: "keywords", keywords: ["familienplaner app"] },
        limit: 1,
      },
      credentials,
    );

    expect(response.actualCostMicros).toBe(12_120);
    expect(response.providerTaskId).toBe(taskId);
    expect(response.items).toHaveLength(1);
    expect(response.items[0].searchVolume).toBe(40);
    const history = response.items[0].monthlySearchVolumes;
    expect(history).toHaveLength(60);
    expect(history[0]).toEqual({ month: "2021-02", searchVolume: 37 });
    expect(history.at(-1)).toEqual({ month: "2026-01", searchVolume: 96 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...input, country: "ZZ" },
    { ...input, language: "zz" },
    { ...input, limit: 101 },
    { ...input, source: { type: "domain", domain: "example.org/path" } },
    {
      ...input,
      source: { type: "url", url: "https://example.org/?private=example" },
    },
    { ...input, source: { type: "url", url: "http://example.org/" } },
    { ...input, source: { type: "keywords", keywords: [""] } },
  ] satisfies SeoKeywordInput[])(
    "fails invalid requests before transmission",
    async (invalid) => {
      const request = stubResponse({});
      await expect(
        dataForSeoProvider.execute("keywordResearch", invalid, credentials),
      ).rejects.toMatchObject({
        code: "SEO_PROVIDER_INVALID_INPUT",
        disposition: "not_sent",
        actualCostMicros: 0,
      });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("preserves known vendor cost on rejection and withholds provider text", async () => {
    const request = stubResponse({
      status_code: 20000,
      tasks: [
        {
          id: taskId,
          status_code: 40202,
          status_message: "private diagnostic in provider body",
          cost: 0,
          result: null,
        },
      ],
    });
    await expect(
      dataForSeoProvider.execute("keywordResearch", input, credentials),
    ).rejects.toMatchObject({
      message: "SEO_PROVIDER_RATE_LIMITED",
      disposition: "rejected",
      actualCostMicros: 0,
      providerTaskId: taskId,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("preserves empty provider results with any observed task cost", async () => {
    stubResponse({
      status_code: 20000,
      tasks: [{ id: taskId, status_code: 40102, cost: 0.012, result: null }],
    });
    await expect(
      dataForSeoProvider.execute("keywordResearch", input, credentials),
    ).resolves.toMatchObject({
      items: [],
      actualCostMicros: 12_000,
      providerTaskId: taskId,
    });
  });

  it("preserves unknown cost on successful results", async () => {
    stubResponse({
      status_code: 20000,
      tasks: [{ id: taskId, status_code: 20000, result: null }],
    });
    await expect(
      dataForSeoProvider.execute("keywordResearch", input, credentials),
    ).resolves.toMatchObject({
      items: [],
      actualCostMicros: null,
      providerTaskId: taskId,
    });
  });

  it("rejects mismatched markets with observed cost", async () => {
    stubResponse({
      ...responseBody,
      tasks: [
        {
          ...responseBody.tasks[0],
          result: [{ ...responseBody.tasks[0].result[0], location_code: 2840 }],
        },
      ],
    });
    await expect(
      dataForSeoProvider.execute("keywordResearch", input, credentials),
    ).rejects.toMatchObject({
      message: "SEO_PROVIDER_INVALID_RESPONSE",
      disposition: "ambiguous",
      actualCostMicros: 12_240,
    });
  });

  it("does not resend after loss of transmission acknowledgement", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("network diagnostic"));
    vi.stubGlobal("fetch", request);
    await expect(
      dataForSeoProvider.execute("keywordResearch", input, credentials),
    ).rejects.toMatchObject({
      message: "SEO_PROVIDER_REQUEST_UNCERTAIN",
      disposition: "ambiguous",
      actualCostMicros: null,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
