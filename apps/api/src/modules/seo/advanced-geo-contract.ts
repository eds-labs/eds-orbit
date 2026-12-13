import { z } from "zod";

export const geoPlatform = z.enum([
  "google_ai_mode",
  "google_ai_overviews",
  "chatgpt_search",
]);
export type GeoPlatform = z.infer<typeof geoPlatform>;
export const geoCountry = z.enum(["DE", "GB", "US"]);
export const geoLanguage = z.enum(["de", "en"]);
export const geoMethod = "observed_search_surface" as const;
export const geoSchemaVersion = 1 as const;
export const geoPricingVersion = "dataforseo-geo-live-2026-12-13";
export const geoMaxEstimateMicros = 4_000;
export const geoMaxCitations = 60;
export const geoMaxEntities = 12;

const googleMarkets = [
  { country: "DE", languages: ["de", "en"] },
  { country: "GB", languages: ["en"] },
  { country: "US", languages: ["en"] },
] as const;
const chatMarkets = [
  { country: "DE", languages: ["en"] },
  { country: "GB", languages: ["en"] },
  { country: "US", languages: ["en"] },
] as const;
export const geoLocations = { DE: 2276, GB: 2826, US: 2840 } as const;

export const geoPlatforms = [
  {
    id: "google_ai_mode",
    label: "Google AI Mode",
    supported: true,
    method: geoMethod,
    reason: null,
    documentation:
      "https://docs.dataforseo.com/v3/serp/google/ai_mode/live/advanced/",
    markets: googleMarkets,
  },
  {
    id: "google_ai_overviews",
    label: "Google AI Overviews",
    supported: true,
    method: geoMethod,
    reason: null,
    documentation:
      "https://docs.dataforseo.com/v3/serp/google/organic/live/advanced/",
    markets: googleMarkets,
  },
  {
    id: "chatgpt_search",
    label: "ChatGPT Search",
    supported: true,
    method: geoMethod,
    reason: null,
    documentation:
      "https://docs.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced/",
    markets: chatMarkets,
  },
  {
    id: "perplexity",
    label: "Perplexity",
    supported: false,
    method: null,
    reason: "developer_api",
    documentation: "https://docs.perplexity.ai/docs/getting-started/overview",
    markets: [],
  },
  {
    id: "microsoft_copilot",
    label: "Microsoft Copilot",
    supported: false,
    method: null,
    reason: "publisher_aggregates",
    documentation:
      "https://www.bing.com/webmasters/help/ai-performance-9f8e7d6c",
    markets: [],
  },
  {
    id: "gemini",
    label: "Gemini",
    supported: false,
    method: null,
    reason: "adapter_unavailable",
    documentation:
      "https://docs.dataforseo.com/v3/ai_optimization/llm_scraper/overview/",
    markets: [],
  },
] as const;

export function isGeoMarket(
  platform: GeoPlatform,
  country: z.infer<typeof geoCountry>,
  language: z.infer<typeof geoLanguage>,
) {
  return geoPlatforms.some(
    (source) =>
      source.id === platform &&
      source.markets.some(
        (market) =>
          market.country === country &&
          (market.languages as readonly string[]).includes(language),
      ),
  );
}

export const geoEntity = z.strictObject({
  kind: z.enum(["brand", "product", "competitor"]),
  name: z.string().min(2).max(100),
  domain: z.string().max(253).nullish(),
});
export const geoPromptWrite = z.strictObject({
  question: z.string().min(3).max(300),
  groupName: z.string().min(1).max(100),
  keywordClusterId: z.uuid().nullish(),
  platform: geoPlatform,
  country: geoCountry,
  language: geoLanguage,
  entities: z.array(geoEntity).min(1).max(geoMaxEntities),
  active: z.boolean().default(true),
});
export type GeoPromptWrite = z.output<typeof geoPromptWrite>;
export type GeoEntity = z.output<typeof geoEntity>;
export const geoPromptRun = z.strictObject({ promptId: z.uuid() });

export const geoPromptPage = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  groupName: z.string().max(100).optional(),
  keywordClusterId: z.uuid().optional(),
  query: z.string().trim().min(1).max(100).optional(),
  active: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

const geoCitation = z.strictObject({
  url: z.string().max(2_048),
  domain: z.string().max(253),
  title: z.string().max(300).nullable(),
  landingPage: z.boolean(),
  role: z.enum(["citation", "answer_link"]),
});
const geoMention = geoEntity.extend({
  domain: z.string().max(253).nullable(),
  mentioned: z.boolean().nullable(),
  cited: z.boolean().nullable(),
});
export const geoObservation = z.strictObject({
  kind: z.literal("geo"),
  schemaVersion: z.literal(geoSchemaVersion),
  promptId: z.uuid(),
  question: z.string().max(300),
  groupName: z.string().max(100),
  keywordClusterId: z.uuid().nullable(),
  platform: geoPlatform,
  country: geoCountry,
  language: geoLanguage,
  locationCode: z.int().positive(),
  device: z.literal("desktop"),
  method: z.literal(geoMethod),
  provider: z.literal("dataforseo"),
  model: z.string().max(100).nullable(),
  observedAt: z.iso.datetime(),
  sourceUpdatedAt: z.iso.datetime().nullable(),
  sampleCount: z.union([z.literal(0), z.literal(1)]),
  quality: z.enum(["answer", "no_answer", "partial", "unavailable"]),
  comparisonKey: z.string().regex(/^[a-f0-9]{64}$/),
  mentions: z.array(geoMention).max(geoMaxEntities),
  citations: z.array(geoCitation).max(geoMaxCitations),
  limitations: z
    .array(
      z.enum([
        "sample_only",
        "generated_answer_missing",
        "model_not_disclosed",
        "answer_coverage_incomplete",
        "citation_coverage_incomplete",
        "capture_unavailable",
      ]),
    )
    .max(6),
});
export type GeoObservation = z.output<typeof geoObservation>;
