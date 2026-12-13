import { createHash } from "node:crypto";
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
  type SeoKeywordProviderErrorCode,
} from "./capabilities.ts";
import { dataForSeoMarkets } from "./dataforseo-markets.ts";

export const DATAFORSEO = "dataforseo";
export const DATAFORSEO_PRICING_VERSION = "labs-google-2026-12-13";
const apiBase = "https://api.dataforseo.com/v3/dataforseo_labs/google/";
const taskMicros = 12_000;
const itemMicros = 120;
const maxItems = 100;
const maxBodyBytes = 8 * 1024 * 1024;
const requestTimeoutMs = 20_000;

type RequestPlan = {
  endpoint:
    "keyword_ideas/live" | "ranked_keywords/live" | "keyword_overview/live";
  body: Record<string, unknown>;
  locationCode: number;
  languageCode: string;
  maxResults: number;
};

function invalidInput(): never {
  throw new SeoKeywordProviderError(
    "SEO_PROVIDER_INVALID_INPUT",
    "not_sent",
    0,
  );
}

function domain(input: string): string {
  const trimmed = input.trim();
  if (/[\s%\/:@?#\\]/u.test(trimmed)) return invalidInput();
  const host = domainToASCII(trimmed.replace(/\.$/, "")).toLowerCase();
  if (
    host.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/.test(
      host,
    ) ||
    /\.(?:localhost|local|internal|onion|invalid)$/.test(host)
  ) {
    return invalidInput();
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
    return invalidInput();
  }
  domain(url.hostname);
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
    return invalidInput();
  }

  const common = {
    location_code: market.code,
    language_code: languageCode,
    include_clickstream_data: false,
  };
  const shared = { locationCode: market.code, languageCode };
  if (input.source.type !== "keywords") {
    if (operation !== "keywordResearch") return invalidInput();
    const target =
      input.source.type === "domain"
        ? domain(input.source.domain).replace(/^www\.(?=[^.]+\.)/, "")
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
    return invalidInput();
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

const amount = z
  .number()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER / 1_000_000);
const taskSchema = z.object({
  id: z.guid().nullish(),
  status_code: z.number().int(),
  cost: amount.nullish(),
  result: z.array(z.unknown()).max(1).nullish(),
});
const envelopeSchema = z.object({
  status_code: z.number().int(),
  cost: amount.nullish(),
  tasks: z.array(taskSchema).max(1).nullish(),
});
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
        .max(60)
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

function costInMicros(value: number | null | undefined): number | null {
  return value == null ? null : Math.round(value * 1_000_000);
}

function providerStatus(
  status: number,
): SeoKeywordProviderErrorCode | undefined {
  switch (status) {
    case 401:
    case 40100:
    case 40207:
      return "SEO_PROVIDER_INVALID_CREDENTIALS";
    case 402:
    case 40200:
    case 40203:
    case 40210:
      return "SEO_PROVIDER_PAYMENT_REQUIRED";
    case 429:
    case 40202:
    case 40209:
      return "SEO_PROVIDER_RATE_LIMITED";
    case 404:
    case 40201:
    case 40205:
    case 40206:
    case 40400:
    case 40501:
    case 40503:
    case 40505:
    case 40506:
    case 40507:
      return "SEO_PROVIDER_REJECTED";
    default:
      return undefined;
  }
}

function intent(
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

function updatedAt(value: string | null | undefined): string | null {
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
    intent: intent(row.search_intent_info?.main_intent),
    monthlySearchVolumes: [...months]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([month, searchVolume]) => ({ month, searchVolume })),
    sourceUpdatedAt: updatedAt(info?.last_updated_time),
  };
}

export const dataForSeoCredentialsSchema = z
  .object({
    login: z
      .string()
      .min(1)
      .max(512)
      .regex(/^[^:\p{Cc}]+$/u),
    password: z
      .string()
      .min(1)
      .max(8192)
      .regex(/^[^\p{Cc}]+$/u),
  })
  .strict();

function basicAuth(credentials: SeoKeywordCredentials): string {
  if (!dataForSeoCredentialsSchema.safeParse(credentials).success) {
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_INVALID_CREDENTIALS",
      "not_sent",
      0,
    );
  }
  return `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`, "utf8").toString("base64")}`;
}

async function parseBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing provider response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Provider response is too large");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } finally {
    reader.releaseLock();
  }
}

async function execute(
  operation: SeoKeywordOperation,
  input: SeoKeywordInput,
  credentials: SeoKeywordCredentials,
  requestKey?: string,
) {
  const plan = requestPlan(operation, input);
  const authorization = basicAuth(credentials);
  const tag = requestKey
    ? createHash("sha256").update(requestKey).digest("hex")
    : undefined;
  const response = await fetch(apiBase + plan.endpoint, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(requestTimeoutMs),
    body: JSON.stringify([{ ...plan.body, tag }]),
  }).catch(() => {
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_REQUEST_UNCERTAIN",
      "ambiguous",
    );
  });

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    const code = providerStatus(response.status);
    if (code) throw new SeoKeywordProviderError(code, "rejected");
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_REQUEST_UNCERTAIN",
      "ambiguous",
    );
  }
  const parsed = envelopeSchema.safeParse(
    await parseBody(response).catch(() => undefined),
  );
  if (!parsed.success) {
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_INVALID_RESPONSE",
      "ambiguous",
    );
  }

  const body = parsed.data;
  const task = body.tasks?.[0];
  const actualCostMicros = costInMicros(body.cost ?? task?.cost);
  const providerTaskId = task?.id ?? null;
  const status =
    body.status_code === 20000 ? task?.status_code : body.status_code;
  if (status !== 20000 && status !== 40102) {
    const code = status === undefined ? undefined : providerStatus(status);
    throw new SeoKeywordProviderError(
      code ?? "SEO_PROVIDER_REQUEST_UNCERTAIN",
      code ? "rejected" : "ambiguous",
      actualCostMicros,
      providerTaskId,
    );
  }

  const invalidResponse = () =>
    new SeoKeywordProviderError(
      "SEO_PROVIDER_INVALID_RESPONSE",
      "ambiguous",
      actualCostMicros,
      providerTaskId,
    );
  if (status === 20000 && task?.result === undefined) throw invalidResponse();
  const items = new Map<string, SeoKeywordObservation>();
  for (const entry of task?.result ?? []) {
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
    observedAt: new Date().toISOString(),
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
