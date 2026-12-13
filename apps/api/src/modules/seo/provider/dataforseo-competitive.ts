import { z } from "zod";
import {
  DATAFORSEO,
  dataForSeoDomain,
  dataForSeoIntent,
  dataForSeoUpdatedAt,
  invalidDataForSeoInput,
} from "./dataforseo.ts";
import { dataForSeoMarkets } from "./dataforseo-markets.ts";
import {
  dataForSeoSerpCountryCodes,
  dataForSeoSerpLanguages,
  dataForSeoSerpLocations,
} from "./dataforseo-serp-locations.ts";
import { executeDataForSeoRequest } from "./dataforseo-transport.ts";
import {
  seoCompetitiveCapabilities,
  type SeoCompetitiveCapability,
  type SeoCompetitiveInput,
  type SeoCompetitiveProvider,
  type SeoCompetitiveResult,
  type SeoCompetitorInput,
  type SeoSerpInput,
  type SeoSerpItem,
} from "./competitive.ts";

export const DATAFORSEO_COMPETITIVE_PRICING_VERSION =
  "serp-labs-google-2026-12-13";
const serpEndpoint = "serp/google/organic/live/advanced";
const livePagePriceMicros = 2_000;
const labsBasePriceMicros = 12_000;
const labsItemPriceMicros = 120;
const maxDepth = 100;
const maxItems = 100;
const maxSerpItems = 2_000;
const pricedOperators =
  /(?:allinanchor|allintext|allintitle|allinurl|cache|define|definition|filetype|id|inanchor|info|intext|intitle|inurl|link|site)\s*:/iu;

function normalizedDomain(value: string) {
  return dataForSeoDomain(value).replace(/^www\.(?=[^.]+\.)/, "");
}

function googleSerpPlan(input: SeoSerpInput) {
  const keyword = input.keyword.normalize("NFKC").trim();
  const country = input.country.toUpperCase();
  const language = dataForSeoSerpLanguages.find(
    (code) => code.toLowerCase() === input.language.toLowerCase(),
  );
  const national = dataForSeoSerpCountryCodes[country];
  const location = input.location ?? national;
  if (
    input.engine !== "google" ||
    !language ||
    !national ||
    location === undefined ||
    !Number.isSafeInteger(location) ||
    (location !== national &&
      dataForSeoSerpLocations[location]?.country !== country) ||
    !["desktop", "mobile"].includes(input.device) ||
    !Number.isInteger(input.depth) ||
    input.depth < 1 ||
    input.depth > maxDepth ||
    !keyword ||
    [...keyword].length > 160 ||
    /\p{Cc}/u.test(keyword) ||
    pricedOperators.test(keyword) ||
    (input.domains?.length ?? 0) > 21
  )
    return invalidDataForSeoInput();
  const domains = [...new Set((input.domains ?? []).map(normalizedDomain))];
  return {
    keyword,
    country,
    language,
    location,
    domains,
    payload: {
      keyword: keyword.replaceAll("%", "%25").replaceAll("+", "%2B"),
      location_code: location,
      language_code: language,
      depth: input.depth,
      device: input.device,
      os: input.device === "desktop" ? "windows" : "android",
    },
  };
}

function googleLabsPlan(input: SeoCompetitorInput) {
  const country = input.country.toUpperCase();
  const market = dataForSeoMarkets[country];
  const language = market?.languages.find(
    (code) => code.toLowerCase() === input.language.toLowerCase(),
  );
  if (
    !market ||
    !language ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > maxItems
  )
    return invalidDataForSeoInput();
  const domain = normalizedDomain(input.domain);
  const competitor = input.competitor
    ? normalizedDomain(input.competitor)
    : null;
  if (competitor === domain) return invalidDataForSeoInput();
  const common = {
    location_code: market.code,
    language_code: language,
    include_clickstream_data: false,
    item_types: ["organic"],
    limit: input.limit,
  };
  const shared = {
    country,
    language,
    domain,
    competitor,
    location: market.code,
  };
  const target = competitor ?? domain;
  switch (input.mode) {
    case "discover":
      if (competitor) return invalidDataForSeoInput();
      return {
        ...shared,
        endpoint: "dataforseo_labs/google/competitors_domain/live" as const,
        payload: { ...common, target: domain },
      };
    case "keywords":
      return {
        ...shared,
        endpoint: "dataforseo_labs/google/ranked_keywords/live" as const,
        payload: {
          ...common,
          target,
          order_by: ["ranked_serp_element.serp_item.rank_group,asc"],
        },
      };
    case "pages":
      return {
        ...shared,
        endpoint: "dataforseo_labs/google/relevant_pages/live" as const,
        payload: { ...common, target, order_by: ["metrics.organic.etv,desc"] },
      };
    case "shared":
    case "exclusive":
      if (!competitor) return invalidDataForSeoInput();
      const exclusive = input.mode === "exclusive";
      return {
        ...shared,
        endpoint: "dataforseo_labs/google/domain_intersection/live" as const,
        payload: {
          ...common,
          target1: exclusive ? competitor : domain,
          target2: exclusive ? domain : competitor,
          intersections: !exclusive,
        },
      };
    default:
      return invalidDataForSeoInput();
  }
}

const vendorType = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const metric = z.number().nonnegative().nullish();
const count = z.number().int().nonnegative().nullish();
const vendorText = z.string().max(8192).nullish();
const rankSchema = z.object({
  type: vendorType,
  rank_group: count,
  rank_absolute: count,
  domain: vendorText,
  url: vendorText,
  title: vendorText,
  description: vendorText,
  is_video: z.boolean().nullish(),
  is_image: z.boolean().nullish(),
});
const serpSchema = z.object({
  type: z.literal("organic").optional(),
  keyword: z.string().max(300),
  location_code: z.number().int(),
  language_code: z.string().max(20),
  pages_count: count,
  datetime: z.string().max(40).nullish(),
  item_types: z.array(vendorType).max(256).nullish(),
  items: z.array(rankSchema).max(maxSerpItems).nullable(),
});
const labsSchema = z.object({
  se_type: z.literal("google").optional(),
  location_code: z.number().int(),
  language_code: z.string().max(20),
  target: vendorText,
  target1: vendorText,
  target2: vendorText,
  total_count: count,
  items: z.array(z.unknown()).max(maxItems).nullable(),
});
const organicMetricsSchema = z
  .object({
    count,
    etv: metric,
    pos_1: count,
    pos_2_3: count,
    pos_4_10: count,
    pos_11_20: count,
    pos_21_30: count,
    pos_31_40: count,
    pos_41_50: count,
    pos_51_60: count,
    pos_61_70: count,
    pos_71_80: count,
    pos_81_90: count,
    pos_91_100: count,
  })
  .nullish();
const groupedMetrics = z.object({ organic: organicMetricsSchema }).nullish();
const competitorSchema = z.object({
  domain: z.string().max(253),
  intersections: count,
  avg_position: metric,
  full_domain_metrics: groupedMetrics,
});
const pageSchema = z.object({
  page_address: z.string().max(8192),
  metrics: groupedMetrics,
});
const keywordData = z.object({
  keyword: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}]+$/u),
  keyword_info: z
    .object({ search_volume: count, last_updated_time: vendorText })
    .nullish(),
  search_intent_info: z.object({ main_intent: vendorText }).nullish(),
});
const rankedKeywordSchema = z.object({
  keyword_data: keywordData,
  ranked_serp_element: z
    .object({
      serp_item: rankSchema.nullish(),
      last_updated_time: vendorText,
    })
    .nullish(),
});
const intersectionSchema = z.object({
  keyword_data: keywordData,
  first_domain_serp_element: rankSchema.nullish(),
  second_domain_serp_element: rankSchema.nullish(),
});
type Rank = z.output<typeof rankSchema>;

function providerDomain(value: string | null | undefined) {
  if (!value) return null;
  try {
    return dataForSeoDomain(value);
  } catch {
    return null;
  }
}

function providerUrl(value: string | null | undefined) {
  if (!value || value.length > 2048 || /[\p{Cc}\\]/u.test(value)) return null;
  const url = URL.parse(value);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !providerDomain(url.hostname)
  )
    return null;
  return url.href;
}

function cleanText(value: string | null | undefined, maximum: number) {
  return (
    value
      ?.replace(/\p{Cc}/gu, " ")
      .trim()
      .slice(0, maximum) || null
  );
}

function position(value: number | null | undefined) {
  return typeof value === "number" && value > 0 ? value : null;
}

function normalizeRank(row: Rank): SeoSerpItem {
  const url = providerUrl(row.url);
  const domain = url ? new URL(url).hostname : providerDomain(row.domain);
  return {
    type: row.type,
    absolutePosition: position(row.rank_absolute),
    organicPosition: row.type === "organic" ? position(row.rank_group) : null,
    domain,
    url,
    title: cleanText(row.title, 300),
    description: cleanText(row.description, 600),
    contentType:
      row.type !== "organic"
        ? null
        : row.is_video
          ? "video"
          : row.is_image
            ? "image"
            : "web",
  };
}

function domainMatches(candidate: string, domain: string) {
  return candidate === domain || candidate.endsWith("." + domain);
}

function organicSummary(source: z.output<typeof organicMetricsSchema>) {
  const sum = (...values: (number | null | undefined)[]) =>
    values.reduce<number | null>(
      (total, value) =>
        total === null || value == null ? null : total + value,
      0,
    );
  return {
    rankingKeywords: source?.count ?? null,
    estimatedTraffic: source?.etv ?? null,
    top3: sum(source?.pos_1, source?.pos_2_3),
    top10: sum(source?.pos_1, source?.pos_2_3, source?.pos_4_10),
    top20: sum(
      source?.pos_1,
      source?.pos_2_3,
      source?.pos_4_10,
      source?.pos_11_20,
    ),
    top100: sum(
      source?.pos_1,
      source?.pos_2_3,
      source?.pos_4_10,
      source?.pos_11_20,
      source?.pos_21_30,
      source?.pos_31_40,
      source?.pos_41_50,
      source?.pos_51_60,
      source?.pos_61_70,
      source?.pos_71_80,
      source?.pos_81_90,
      source?.pos_91_100,
    ),
  };
}

async function googleSerp(
  input: SeoSerpInput,
  plan: ReturnType<typeof googleSerpPlan>,
  credentials: Parameters<SeoCompetitiveProvider["execute"]>[2],
  requestKey: string | undefined,
): Promise<SeoCompetitiveResult> {
  const {
    entries,
    metadata,
    actualCostMicros,
    providerTaskId,
    observedAt,
    invalidResponse,
  } = await executeDataForSeoRequest(
    serpEndpoint,
    plan.payload,
    credentials,
    requestKey,
  );
  const raw =
    entries[0] === undefined ? null : serpSchema.safeParse(entries[0]);
  if (
    (metadata?.device != null && metadata.device !== plan.payload.device) ||
    (metadata?.os != null && metadata.os !== plan.payload.os) ||
    (raw &&
      (!raw.success ||
        raw.data.location_code !== plan.location ||
        raw.data.language_code.toLowerCase() !== plan.language.toLowerCase() ||
        ![
          plan.keyword.toLowerCase(),
          plan.payload.keyword.toLowerCase(),
        ].includes(raw.data.keyword.normalize("NFKC").trim().toLowerCase())))
  )
    throw invalidResponse();
  const response = raw?.data;
  const results = (response?.items ?? [])
    .map(normalizeRank)
    .filter(
      (item) =>
        item.organicPosition === null || item.organicPosition <= input.depth,
    );
  const organic = results
    .filter((item) => item.organicPosition !== null)
    .sort((left, right) => left.organicPosition! - right.organicPosition!);
  const positions = new Set(organic.map((item) => item.organicPosition));
  let verifiedDepth = 0;
  while (positions.has(verifiedDepth + 1)) verifiedDepth += 1;
  const features = [
    ...new Set(
      [
        ...(response?.item_types ?? []),
        ...results.map((item) => item.type),
      ].filter((type) => type !== "organic"),
    ),
  ].sort();
  return {
    kind: "serp",
    actualCostMicros,
    providerTaskId,
    observedAt,
    country: plan.country,
    language: plan.language,
    location: plan.location,
    engine: input.engine,
    device: input.device,
    keyword: plan.keyword,
    depth: input.depth,
    observedDepth: organic.at(-1)?.organicPosition ?? 0,
    verifiedDepth,
    pagesFetched: response?.pages_count ?? null,
    sourceUpdatedAt: dataForSeoUpdatedAt(response?.datetime),
    results,
    features,
    competitionDensity: {
      organicResults: organic.length,
      distinctDomains: new Set(
        organic.flatMap((item) =>
          item.domain ? [item.domain.replace(/^www\./, "")] : [],
        ),
      ).size,
    },
    intent: null,
    rankings: plan.domains.map((domain) => {
      const match = organic.find(
        (item) => item.domain && domainMatches(item.domain, domain),
      );
      return {
        domain,
        position: match?.organicPosition ?? null,
        url: match?.url ?? null,
      };
    }),
  };
}

function keywordObservation(
  data: z.output<typeof keywordData>,
  own: Rank | null | undefined,
  competitor: Rank | null | undefined,
  timestamp?: string | null,
) {
  return {
    keyword: data.keyword,
    searchVolume: data.keyword_info?.search_volume ?? null,
    intent: dataForSeoIntent(data.search_intent_info?.main_intent),
    ownPosition: own?.type === "organic" ? position(own.rank_group) : null,
    ownUrl: own?.type === "organic" ? providerUrl(own.url) : null,
    competitorPosition:
      competitor?.type === "organic" ? position(competitor.rank_group) : null,
    competitorUrl:
      competitor?.type === "organic" ? providerUrl(competitor.url) : null,
    sourceUpdatedAt: dataForSeoUpdatedAt(timestamp),
  };
}

async function googleLabs(
  input: SeoCompetitorInput,
  plan: ReturnType<typeof googleLabsPlan>,
  credentials: Parameters<SeoCompetitiveProvider["execute"]>[2],
  requestKey: string | undefined,
): Promise<SeoCompetitiveResult> {
  const {
    entries,
    actualCostMicros,
    providerTaskId,
    observedAt,
    invalidResponse,
  } = await executeDataForSeoRequest(
    plan.endpoint,
    plan.payload,
    credentials,
    requestKey,
  );
  const raw =
    entries[0] === undefined ? null : labsSchema.safeParse(entries[0]);
  if (
    raw &&
    (!raw.success ||
      raw.data.location_code !== plan.location ||
      raw.data.language_code.toLowerCase() !== plan.language.toLowerCase() ||
      (raw.data.items?.length ?? 0) > input.limit)
  )
    throw invalidResponse();
  const response = raw?.data;
  if (response) {
    for (const key of ["target", "target1", "target2"] as const) {
      const received = response[key];
      const expected =
        key in plan.payload
          ? plan.payload[key as keyof typeof plan.payload]
          : null;
      if (
        received &&
        typeof expected === "string" &&
        providerDomain(received)?.replace(/^www\./, "") !== expected
      )
        throw invalidResponse();
    }
  }
  const common = {
    actualCostMicros,
    providerTaskId,
    observedAt,
    country: plan.country,
    language: plan.language,
    domain: plan.domain,
    competitor: plan.competitor,
    limit: input.limit,
    totalCount: response?.total_count ?? null,
  };
  const items = response?.items ?? [];
  function parse<T>(schema: z.ZodType<T>, item: unknown): T {
    const checked = schema.safeParse(item);
    if (!checked.success) throw invalidResponse();
    return checked.data;
  }
  switch (input.mode) {
    case "discover": {
      const unique = new Set([plan.domain]);
      return {
        ...common,
        kind: "competitors",
        mode: input.mode,
        items: items.flatMap((item) => {
          const row = parse(competitorSchema, item);
          const domain = providerDomain(row.domain)?.replace(/^www\./, "");
          if (!domain || unique.has(domain)) return [];
          unique.add(domain);
          return [
            {
              domain,
              sharedKeywords: row.intersections ?? null,
              averagePosition: position(row.avg_position),
              ...organicSummary(row.full_domain_metrics?.organic),
            },
          ];
        }),
      };
    }
    case "pages": {
      const target = plan.competitor ?? plan.domain;
      return {
        ...common,
        kind: "pages",
        mode: input.mode,
        items: items.flatMap((item) => {
          const row = parse(pageSchema, item);
          const url = providerUrl(row.page_address);
          return url && domainMatches(new URL(url).hostname, target)
            ? [{ url, ...organicSummary(row.metrics?.organic) }]
            : [];
        }),
      };
    }
    case "keywords":
      return {
        ...common,
        kind: "keywords",
        mode: input.mode,
        items: items.map((item) => {
          const row = parse(rankedKeywordSchema, item);
          const rank = row.ranked_serp_element?.serp_item;
          return keywordObservation(
            row.keyword_data,
            plan.competitor ? null : rank,
            plan.competitor ? rank : null,
            row.ranked_serp_element?.last_updated_time,
          );
        }),
      };
    case "shared":
    case "exclusive": {
      const exclusive = input.mode === "exclusive";
      return {
        ...common,
        kind: "keywords",
        mode: input.mode,
        items: items.map((item) => {
          const row = parse(intersectionSchema, item);
          return keywordObservation(
            row.keyword_data,
            exclusive ? null : row.first_domain_serp_element,
            exclusive
              ? row.first_domain_serp_element
              : row.second_domain_serp_element,
          );
        }),
      };
    }
  }
}

function researchPlan(
  capability: SeoCompetitiveCapability,
  input: SeoCompetitiveInput,
) {
  if (capability === "competitorIntelligence") {
    if (!("mode" in input)) return invalidDataForSeoInput();
    return { kind: "labs" as const, input, plan: googleLabsPlan(input) };
  }
  if (
    !("keyword" in input) ||
    (capability === "rankTracking" && !input.domains?.length)
  )
    return invalidDataForSeoInput();
  return { kind: "serp" as const, input, plan: googleSerpPlan(input) };
}

export const dataForSeoCompetitiveProvider: SeoCompetitiveProvider = {
  id: DATAFORSEO,
  pricingVersion: DATAFORSEO_COMPETITIVE_PRICING_VERSION,
  capabilities: seoCompetitiveCapabilities,
  estimateCostMicros(capability, input) {
    const research = researchPlan(capability, input);
    return research.kind === "serp"
      ? livePagePriceMicros * Math.ceil(research.input.depth / 10)
      : labsBasePriceMicros + labsItemPriceMicros * research.input.limit;
  },
  execute(capability, input, credentials, requestKey) {
    const research = researchPlan(capability, input);
    return research.kind === "serp"
      ? googleSerp(research.input, research.plan, credentials, requestKey)
      : googleLabs(research.input, research.plan, credentials, requestKey);
  },
};
