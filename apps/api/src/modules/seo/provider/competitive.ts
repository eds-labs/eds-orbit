import type {
  SeoKeywordCredentials,
  SeoKeywordObservation,
  SeoProviderCost,
} from "./capabilities.ts";

export const seoCompetitiveCapabilities = [
  "rankTracking",
  "serpAnalysis",
  "competitorIntelligence",
] as const;
export type SeoCompetitiveCapability =
  (typeof seoCompetitiveCapabilities)[number];

type SearchMarket = { country: string; language: string };

export type SeoSerpInput = SearchMarket & {
  keyword: string;
  engine: "google";
  device: "desktop" | "mobile";
  /** Provider location identifier from that country's location catalog. */
  location?: number | null;
  depth: number;
  domains?: string[];
};

export type SeoCompetitorInput = SearchMarket & {
  domain: string;
  competitor?: string | null;
  mode: "discover" | "keywords" | "pages" | "shared" | "exclusive";
  limit: number;
};

export type SeoCompetitiveInput = SeoSerpInput | SeoCompetitorInput;
type SearchIntent = SeoKeywordObservation["intent"];

export type SeoSerpItem = {
  type: string;
  absolutePosition: number | null;
  organicPosition: number | null;
  domain: string | null;
  url: string | null;
  title: string | null;
  description: string | null;
  contentType: "web" | "video" | "image" | null;
};

export type SeoSerpResult = SeoProviderCost &
  SearchMarket & {
    kind: "serp";
    engine: "google";
    device: "desktop" | "mobile";
    location: number;
    depth: number;
    observedDepth: number;
    verifiedDepth: number;
    pagesFetched: number | null;
    sourceUpdatedAt: string | null;
    results: SeoSerpItem[];
    features: string[];
    competitionDensity: { organicResults: number; distinctDomains: number };
    rankings: { domain: string; position: number | null; url: string | null }[];
    keyword: string;
    intent: SearchIntent;
  };

type OrganicMetrics = {
  rankingKeywords: number | null;
  estimatedTraffic: number | null;
  top3: number | null;
  top10: number | null;
  top20: number | null;
  top100: number | null;
};

export type SeoCompetitorObservation = OrganicMetrics & {
  domain: string;
  sharedKeywords: number | null;
  averagePosition: number | null;
};

export type SeoCompetitorKeyword = {
  keyword: string;
  searchVolume: number | null;
  intent: SearchIntent;
  ownPosition: number | null;
  ownUrl: string | null;
  competitorPosition: number | null;
  competitorUrl: string | null;
  sourceUpdatedAt: string | null;
};

export type SeoCompetitorPage = OrganicMetrics & { url: string };

type LabsResult = SeoProviderCost &
  SearchMarket & {
    domain: string;
    competitor: string | null;
    limit: number;
    totalCount: number | null;
  };

export type SeoCompetitiveResult =
  | SeoSerpResult
  | (LabsResult &
      (
        | {
            kind: "competitors";
            mode: "discover";
            items: SeoCompetitorObservation[];
          }
        | {
            kind: "keywords";
            mode: "keywords" | "shared" | "exclusive";
            items: SeoCompetitorKeyword[];
          }
        | { kind: "pages"; mode: "pages"; items: SeoCompetitorPage[] }
      ));

export type SeoCompetitiveProvider = {
  id: string;
  pricingVersion: string;
  capabilities: readonly SeoCompetitiveCapability[];
  estimateCostMicros(
    capability: SeoCompetitiveCapability,
    input: SeoCompetitiveInput,
  ): number;
  execute(
    capability: SeoCompetitiveCapability,
    input: SeoCompetitiveInput,
    credentials: SeoKeywordCredentials,
    requestKey?: string,
  ): Promise<SeoCompetitiveResult>;
};
