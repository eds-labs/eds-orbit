import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeGeoCapture,
  normalizeGeoObservation,
  planGeoCapture,
  type GeoCaptureInput,
} from "./advanced-geo.ts";
import { SeoKeywordProviderError } from "./capabilities.ts";

const prompt: GeoCaptureInput = {
  promptId: "08061654-0696-4629-8000-9d8abd5829ae",
  question: "Welcher Familienkalender passt zu Familien?",
  groupName: "Familien",
  websiteUrl: "https://family.example.org/ratgeber/",
  country: "DE",
  language: "de",
  platform: "google_ai_mode",
  entities: [
    { kind: "brand", name: "FamilyPlan", domain: "family.example.org" },
    { kind: "product", name: "FamilyPlan Plus" },
    { kind: "competitor", name: "CalendarNow", domain: "rival.example.org" },
  ],
};
const observedAt = "2026-12-13T16:30:24.000Z";
const taskId = "e55872ee-b33f-4e15-8391-a99efcc47865";

function result(input: GeoCaptureInput, items: unknown[]) {
  return {
    keyword: input.question,
    location_code: 2276,
    language_code: input.language,
    datetime: "2026-12-13 16:30:00 +00:00",
    items_count: items.length,
    items,
  };
}
function normalize(input: GeoCaptureInput, raw: unknown) {
  return normalizeGeoObservation(input, planGeoCapture(input), {
    entries: raw == null ? [] : [raw],
    metadata: undefined,
    invalidResponse: () =>
      new SeoKeywordProviderError(
        "SEO_PROVIDER_INVALID_RESPONSE",
        "ambiguous",
        4_000,
        taskId,
      ),
    actualCostMicros: 4_000,
    observedAt,
    providerTaskId: taskId,
  });
}
function mockResult(value: unknown) {
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      status_code: 20000,
      cost: 0.004,
      tasks: [{ status_code: 20000, id: taskId, result: [value] }],
    }),
  );
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => vi.unstubAllGlobals());

describe("DataForSEO GEO capture contract", () => {
  it("quotes and sends one AI Mode sample with an exact market and a fixed desktop device", async () => {
    const request = mockResult({
      ...result(prompt, [
        {
          type: "ai_overview",
          markdown:
            "**FamilyPlan** eignet sich für Gruppen. FamilyPlan Plus hat eine Kalenderansicht.",
          items: [
            {
              type: "ai_overview_element",
              references: [
                {
                  url: "https://family.example.org/ratgeber/vergleich?tracking=private#more",
                  title: "Vergleich",
                },
                { url: "https://rival.example.org/sources", title: "Rival" },
                {
                  url: "https://family.example.org/ratgeber/vergleich",
                  title: "Duplikat",
                },
              ],
              links: [
                {
                  url: "https://family.example.org/elsewhere",
                  title: "Weitere Informationen",
                },
              ],
            },
          ],
        },
      ]),
      type: "ai_mode",
      raw_debug: "not retained",
    });
    const plan = planGeoCapture(prompt);
    expect(plan.estimateMicros).toBe(4_000);
    const response = await executeGeoCapture(
      prompt,
      plan,
      { login: "fake-seo", password: "fake-token" },
      "synthetic-run",
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe(
      "https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced",
    );
    expect(JSON.parse(request.mock.calls[0]?.[1]?.body as string)).toEqual([
      {
        keyword: prompt.question,
        language_code: "de",
        location_code: 2276,
        device: "desktop",
        os: "windows",
        tag: expect.stringMatching(/^[\da-f]{64}$/),
      },
    ]);
    expect(response.receipt.actualCostMicros).toBe(4_000);
    expect(response.data).toMatchObject({
      sampleCount: 1,
      quality: "answer",
      model: null,
      method: "observed_search_surface",
      sourceUpdatedAt: "2026-12-13T16:30:00.000Z",
      mentions: [
        { name: "FamilyPlan", mentioned: true, cited: true },
        { name: "FamilyPlan Plus", mentioned: true, cited: null },
        { name: "CalendarNow", mentioned: false, cited: true },
      ],
      citations: [
        {
          url: "https://family.example.org/ratgeber/vergleich",
          landingPage: true,
          role: "citation",
        },
        {
          url: "https://rival.example.org/sources",
          landingPage: false,
          role: "citation",
        },
        {
          url: "https://family.example.org/elsewhere",
          landingPage: false,
          role: "answer_link",
        },
      ],
    });
    expect(JSON.stringify(response.data)).not.toContain("tracking=private");
    expect(JSON.stringify(response.data)).not.toContain("Kalenderansicht");
    expect(JSON.stringify(response.data)).not.toContain("not retained");
  });

  it("separates a sampled absence from an incomplete or unavailable AI Overview", () => {
    const input = { ...prompt, platform: "google_ai_overviews" as const };
    const plan = planGeoCapture(input);
    expect(plan.estimateMicros).toBe(4_000);
    expect(plan.payload).toMatchObject({
      depth: 10,
      load_async_ai_overview: true,
    });
    const noAnswer = normalize(input, {
      ...result(input, [
        {
          type: "organic",
          title: "FamilyPlan",
          url: "https://family.example.org/ratgeber/",
        },
      ]),
      type: "organic",
      item_types: ["organic"],
    });
    expect(noAnswer).toMatchObject({
      quality: "no_answer",
      sampleCount: 1,
      citations: [],
    });
    expect(noAnswer.mentions[0]).toMatchObject({
      mentioned: false,
      cited: false,
    });
    expect(
      normalize(input, {
        ...result(input, [
          { type: "ai_overview", asynchronous_ai_overview: true, items: null },
        ]),
        type: "organic",
      }),
    ).toMatchObject({
      quality: "partial",
      sampleCount: 0,
      mentions: [
        expect.objectContaining({ mentioned: null, cited: null }),
        expect.objectContaining({ mentioned: null }),
        expect.objectContaining({ mentioned: null }),
      ],
    });
    expect(normalize(input, null)).toMatchObject({
      quality: "unavailable",
      sampleCount: 0,
    });
  });

  it("excludes retrieved ChatGPT links that are not declared answer sources", async () => {
    const input = {
      ...prompt,
      question: "Family calendar recommendations?",
      platform: "chatgpt_search" as const,
      language: "en" as const,
    };
    const fixture = {
      ...result(input, [
        {
          type: "chat_gpt_text",
          markdown: "FamilyPlanet and FamilyPlan Plus have calendars.",
        },
        {
          type: "chat_gpt_products",
          items: [
            {
              type: "chat_gpt_products_element",
              title: "CalendarNow",
              url: "https://rival.example.org/catalogue",
            },
          ],
        },
      ]),
      model: "fixture-model-1",
      search_results: [{ url: "https://rival.example.org/merely-retrieved" }],
      sources: [
        { url: "https://family.example.org/ratgeber/review", title: "Review" },
      ],
    };
    const request = mockResult(fixture);
    const plan = planGeoCapture(input);
    const response = await executeGeoCapture(
      input,
      plan,
      { login: "fake-seo", password: "fake-token" },
      "synthetic-run",
    );
    expect(request.mock.calls[0]?.[0]).toBe(
      "https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced",
    );
    expect(
      JSON.parse(request.mock.calls[0]?.[1]?.body as string)[0],
    ).toMatchObject({ force_web_search: true });
    expect(response.data).toMatchObject({
      model: "fixture-model-1",
      sampleCount: 1,
      mentions: [
        { name: "FamilyPlan", mentioned: true, cited: true },
        { name: "FamilyPlan Plus", mentioned: true, cited: null },
        { name: "CalendarNow", mentioned: true, cited: false },
      ],
      citations: [
        { url: "https://family.example.org/ratgeber/review", role: "citation" },
        { url: "https://rival.example.org/catalogue", role: "answer_link" },
      ],
    });
    expect(
      normalize(input, { ...fixture, model: "fixture-model-2" }).comparisonKey,
    ).not.toBe(response.data.comparisonKey);
  });

  it("rejects cost modifiers, unsupported locales and mismatched provider echoes", () => {
    expect(() =>
      planGeoCapture({
        ...prompt,
        question: "site:example.org welcher Kalender",
      }),
    ).toThrow(SeoKeywordProviderError);
    expect(() =>
      planGeoCapture({ ...prompt, platform: "chatgpt_search" }),
    ).toThrow(SeoKeywordProviderError);
    expect(() =>
      normalize(prompt, { ...result(prompt, []), location_code: 9999 }),
    ).toThrow("SEO_PROVIDER_INVALID_RESPONSE");
    expect(() =>
      normalize(prompt, { ...result(prompt, []), type: "organic" }),
    ).toThrow("SEO_PROVIDER_INVALID_RESPONSE");
    expect(() =>
      normalize(prompt, {
        ...result(prompt, []),
        keyword: "Another customer prompt",
      }),
    ).toThrow("SEO_PROVIDER_INVALID_RESPONSE");
  });

  it("keeps Unicode word boundaries and omits unsafe answer URLs", () => {
    const observed = normalize(
      prompt,
      result(prompt, [
        {
          type: "ai_overview",
          markdown: "FamilyPlanet gehört zur Auswahl.",
          references: [
            { url: "javascript:alert(1)", title: "Unsafe" },
            { url: "http://127.0.0.1/secret", title: "Local" },
            {
              url: "https://family.example.org@foreign.example.org/trick",
              title: "Credentials",
            },
            {
              url: "https://family.example.org.evil.example.org/ratgeber/",
              title: "Different host",
            },
          ],
        },
      ]),
    );
    expect(observed).toMatchObject({
      sampleCount: 0,
      quality: "partial",
      mentions: [
        expect.objectContaining({ mentioned: null, cited: null }),
        expect.anything(),
        expect.anything(),
      ],
      citations: [
        { domain: "family.example.org.evil.example.org", landingPage: false },
      ],
    });
    const complete = normalize(
      prompt,
      result(prompt, [
        { type: "ai_overview", text: "FamilyPlanet gehört zur Auswahl." },
      ]),
    );
    expect(complete.mentions[0]).toMatchObject({ mentioned: false });
  });
});
