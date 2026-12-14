import { domainToASCII } from "node:url";
import { z } from "zod";
import {
  SeoKeywordProviderError,
  seoKeywordOperations,
  type SeoKeywordCredentials,
  type SeoKeywordInput,
  type SeoKeywordObservation,
  type SeoKeywordOperation,
  type SeoKeywordProvider,
} from "./capabilities.ts";
import { dataForSeoMarkets } from "./dataforseo-markets.ts";
import {
  executeDataForSeoRequest,
  type DataForSeoLiveEndpoint,
} from "./dataforseo-transport.ts";
export { dataForSeoCredentialsSchema } from "./dataforseo-transport.ts";

export const DATAFORSEO = "dataforseo";
export const DATAFORSEO_PRICING_VERSION = "labs-google-2026-12-13";
const taskMicros = 12_000;
const itemMicros = 120;
const maxItems = 100;
const maxHistoryMonths = 60;

type RequestPlan = {
  endpoint:
    "keyword_ideas/live" | "ranked_keywords/live" | "keyword_overview/live";
  body: Record<string, unknown>;
  locationCode: number;
  languageCode: string;
  maxResults: number;
};

export function invalidDataForSeoInput(): never {
  throw new SeoKeywordProviderError(
    "SEO_PROVIDER_INVALID_INPUT",
    "not_sent",
    0,
  );
}

export function dataForSeoDomain(input: string): string {
  const trimmed = input.trim();
  if (/[\s%\/:@?#\\]/u.test(trimmed)) return invalidDataForSeoInput();
  const host = domainToASCII(trimmed.replace(/\.$/, "")).toLowerCase();
  if (
    host.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/.test(
      host,
    ) ||
    /\.(?:localhost|local|internal|onion|invalid)$/.test(host)
  ) {
    return invalidDataForSeoInput();
  }
  return host;
}

function page(input: string): string {
  const url = URL.parse(input);
  if (
    !url ||
    input.length > 2048 ||
    !/^https:\/\//i.test(input) ||
    /[?#\\\p{Cc}]/u.test(input) ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    return invalidDataForSeoInput();
  }
  dataForSeoDomain(url.hostname);
  return url.href;
}

function requestPlan(
  operation: SeoKeywordOperation,
  input: SeoKeywordInput,
): RequestPlan {
  const market = dataForSeoMarkets[input.country.toUpperCase()];
  const languageCode = market?.languages.find(
    (language) => language.toLowerCase() === input.language.toLowerCase(),
  );
  if (
    !market ||
    !languageCode ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > maxItems
  ) {
    return invalidDataForSeoInput();
  }

  const common = {
    location_code: market.code,
    language_code: languageCode,
    include_clickstream_data: false,
  };
  const shared = { locationCode: market.code, languageCode };
  if (input.source.type !== "keywords") {
    if (operation !== "keywordResearch") return invalidDataForSeoInput();
    const target =
      input.source.type === "domain"
        ? dataForSeoDomain(input.source.domain).replace(/^www\.(?=[^.]+\.)/, "")
        : page(input.source.url);
    return {
      ...shared,
      endpoint: "ranked_keywords/live",
      body: { ...common, target, item_types: ["organic"], limit: input.limit },
      maxResults: input.limit,
    };
  }

  const keywords = [
    ...new Set(
      input.source.keywords.map((keyword) =>
        keyword.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase(),
      ),
    ),
  ];
  if (
    input.source.keywords.length > maxItems ||
    keywords.length === 0 ||
    keywords.some(
      (keyword) =>
        !keyword ||
        [...keyword].length > 80 ||
        keyword.split(" ").length > 10 ||
        /[\p{Cc}]/u.test(keyword),
    )
  ) {
    return invalidDataForSeoInput();
  }
  if (operation === "keywordResearch") {
    return {
      ...shared,
      endpoint: "keyword_ideas/live",
      body: { ...common, keywords, limit: input.limit },
      maxResults: input.limit,
    };
  }
  const submittedKeywords = keywords.slice(0, input.limit);
  return {
    ...shared,
    endpoint: "keyword_overview/live",
    body: { ...common, keywords: submittedKeywords },
    maxResults: submittedKeywords.length,
  };
}

const resultSchema = z.object({
  se_type: z.literal("google").optional(),
  location_code: z.number().int().nullish(),
  language_code: z.string().max(12).nullish(),
  items: z.array(z.unknown()).max(maxItems).nullable(),
});
const keywordSchema = z.object({
  keyword: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}]+$/u),
  keyword_info: z
    .object({
      search_volume: z.number().int().nonnegative().nullish(),
      cpc: z.number().nonnegative().nullish(),
      competition: z.number().min(0).max(1).nullish(),
      last_updated_time: z.string().max(40).nullish(),
      monthly_searches: z
        .array(
          z.object({
            year: z.number().int().min(1900).max(9999),
            month: z.number().int().min(1).max(12),
            search_volume: z.number().int().nonnegative().nullable(),
          }),
        )
        .nullish(),
    })
    .nullish(),
  keyword_properties: z
    .object({
      keyword_difficulty: z.number().int().min(0).max(100).nullish(),
    })
    .nullish(),
  search_intent_info: z
    .object({
      main_intent: z.string().max(32).nullish(),
    })
    .nullish(),
});

export function dataForSeoIntent(
  value: string | null | undefined,
): SeoKeywordObservation["intent"] {
  switch (value) {
    case "informational":
    case "navigational":
    case "commercial":
    case "transactional":
      return value;
    default:
      return null;
  }
}

export function dataForSeoUpdatedAt(
  value: string | null | undefined,
): string | null {
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2}$/.test(value)
  ) {
    return null;
  }
  const date = Date.parse(value.replace(" ", "T").replace(" ", ""));
  return Number.isNaN(date) ? null : new Date(date).toISOString();
}

function observation(
  row: z.infer<typeof keywordSchema>,
): SeoKeywordObservation {
  const info = row.keyword_info;
  const months = new Map<string, number>();
  for (const point of info?.monthly_searches ?? []) {
    if (point.search_volume == null) continue;
    const month = `${point.year}-${String(point.month).padStart(2, "0")}`;
    months.set(month, point.search_volume);
  }
  return {
    keyword: row.keyword,
    searchVolume: info?.search_volume ?? null,
    cpcUsd: info?.cpc ?? null,
    adsCompetition: info?.competition ?? null,
    organicDifficulty: row.keyword_properties?.keyword_difficulty ?? null,
    intent: dataForSeoIntent(row.search_intent_info?.main_intent),
    monthlySearchVolumes: [...months]
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(-maxHistoryMonths)
      .map(([month, searchVolume]) => ({ month, searchVolume })),
    sourceUpdatedAt: dataForSeoUpdatedAt(info?.last_updated_time),
  };
}

async function execute(
  operation: SeoKeywordOperation,
  input: SeoKeywordInput,
  credentials: SeoKeywordCredentials,
  requestKey?: string,
) {
  const plan = requestPlan(operation, input);
  const {
    entries,
    actualCostMicros,
    providerTaskId,
    observedAt,
    invalidResponse,
  } = await executeDataForSeoRequest(
    ("dataforseo_labs/google/" + plan.endpoint) as DataForSeoLiveEndpoint,
    plan.body,
    credentials,
    requestKey,
  );
  const items = new Map<string, SeoKeywordObservation>();
  for (const entry of entries) {
    const result = resultSchema.safeParse(entry);
    if (
      !result.success ||
      (result.data.location_code != null &&
        result.data.location_code !== plan.locationCode) ||
      (result.data.language_code != null &&
        result.data.language_code.toLowerCase() !==
          plan.languageCode.toLowerCase()) ||
      (result.data.items?.length ?? 0) > plan.maxResults
    ) {
      throw invalidResponse();
    }
    for (const item of result.data.items ?? []) {
      const raw =
        plan.endpoint === "ranked_keywords/live"
          ? (item as { keyword_data?: unknown } | null)?.keyword_data
          : item;
      const parsedKeyword = keywordSchema.safeParse(raw);
      if (!parsedKeyword.success) throw invalidResponse();
      const row = observation(parsedKeyword.data);
      const key = row.keyword.normalize("NFC").toLowerCase();
      if (!items.has(key)) items.set(key, row);
    }
  }
  return {
    items: [...items.values()],
    actualCostMicros,
    providerTaskId,
    observedAt,
  };
}

export const dataForSeoProvider: SeoKeywordProvider = {
  id: DATAFORSEO,
  capabilities: seoKeywordOperations,
  estimateCostMicros(operation, input) {
    return taskMicros + itemMicros * requestPlan(operation, input).maxResults;
  },
  execute,
};
