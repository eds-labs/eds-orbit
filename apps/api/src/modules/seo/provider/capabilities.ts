import type { SeoSearchPerformanceCapability } from "./types.ts";

export const seoKeywordOperations = [
  "keywordResearch",
  "keywordMetrics",
  "keywordTrends",
] as const;
export type SeoKeywordOperation = (typeof seoKeywordOperations)[number];

export const seoProviderCapabilities = [
  "searchPerformance",
  ...seoKeywordOperations,
  "serpAnalysis",
  "rankTracking",
  "competitorIntelligence",
  "backlinkIntelligence",
  "aiSearchVisibility",
] as const;
export type SeoProviderCapability = (typeof seoProviderCapabilities)[number];

export type SeoKeywordInput = {
  country: string;
  language: string;
  limit: number;
  source:
    | { type: "keywords"; keywords: string[] }
    | { type: "domain"; domain: string }
    | { type: "url"; url: string };
};

export type SeoKeywordObservation = {
  keyword: string;
  searchVolume: number | null;
  cpcUsd: number | null;
  adsCompetition: number | null;
  organicDifficulty: number | null;
  intent:
    "informational" | "navigational" | "commercial" | "transactional" | null;
  monthlySearchVolumes: Array<{ month: string; searchVolume: number }>;
  sourceUpdatedAt: string | null;
};

export type SeoProviderCost = {
  actualCostMicros: number | null;
  observedAt: string;
  providerTaskId: string | null;
};

export type SeoKeywordResult = SeoProviderCost & {
  items: SeoKeywordObservation[];
};

export type SeoKeywordCredentials = { login: string; password: string };

export type SeoKeywordProvider = {
  id: string;
  capabilities: readonly SeoKeywordOperation[];
  estimateCostMicros(
    capability: SeoKeywordOperation,
    input: SeoKeywordInput,
  ): number;
  execute(
    capability: SeoKeywordOperation,
    input: SeoKeywordInput,
    credentials: SeoKeywordCredentials,
    requestKey?: string,
  ): Promise<SeoKeywordResult>;
};

export type SeoKeywordProviderErrorCode =
  | "SEO_PROVIDER_INVALID_INPUT"
  | "SEO_PROVIDER_INVALID_CREDENTIALS"
  | "SEO_PROVIDER_RATE_LIMITED"
  | "SEO_PROVIDER_PAYMENT_REQUIRED"
  | "SEO_PROVIDER_REJECTED"
  | "SEO_PROVIDER_REQUEST_UNCERTAIN"
  | "SEO_PROVIDER_INVALID_RESPONSE";

export class SeoKeywordProviderError extends Error {
  constructor(
    public readonly code: SeoKeywordProviderErrorCode,
    public readonly disposition: "not_sent" | "rejected" | "ambiguous",
    public readonly actualCostMicros: number | null = null,
    public readonly providerTaskId: string | null = null,
  ) {
    super(code);
    this.name = "SeoKeywordProviderError";
  }
}

type Market = { country: string; language: string };
type SerpInput = Market & {
  keyword: string;
  engine: string;
  device: "desktop" | "mobile";
  location?: string;
  depth: number;
};
type SerpItem = {
  type: string;
  absolutePosition: number;
  organicPosition: number | null;
  url: string | null;
};

type SeoCapability<Input, Output> = {
  estimateCostMicros(input: Input): number;
  execute(input: Input): Promise<SeoProviderCost & Output>;
};

/** AP02–AP04 contracts. A registry may advertise a capability only with an implementation. */
export type SeoProviderCapabilityContracts = {
  searchPerformance: SeoSearchPerformanceCapability;
  keywordResearch: SeoCapability<
    SeoKeywordInput,
    { items: SeoKeywordObservation[] }
  >;
  keywordMetrics: SeoCapability<
    SeoKeywordInput,
    { items: SeoKeywordObservation[] }
  >;
  keywordTrends: SeoCapability<
    SeoKeywordInput,
    { items: SeoKeywordObservation[] }
  >;
  serpAnalysis: SeoCapability<SerpInput, { items: SerpItem[]; depth: number }>;
  rankTracking: SeoCapability<
    SerpInput & { domains: string[] },
    {
      depth: number;
      rankings: Array<{ domain: string; match: SerpItem | null }>;
    }
  >;
  competitorIntelligence: SeoCapability<
    Market & { domain: string; limit: number },
    { items: Array<{ domain: string; sharedKeywords: number | null }> }
  >;
  backlinkIntelligence: SeoCapability<
    { domain: string; limit: number; cursor?: string },
    { items: Array<{ from: string; to: string }>; nextCursor: string | null }
  >;
  aiSearchVisibility: SeoCapability<
    Market & { query: string; system: string; domains: string[] },
    { mentions: Array<{ domain: string; citedUrls: string[] }> }
  >;
};
