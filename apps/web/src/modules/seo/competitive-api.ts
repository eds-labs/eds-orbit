import { seoPath, websitePath } from "./api";

export function competitivePath(
  projectId: string,
  websiteId: string,
  suffix = "",
) {
  return seoPath(
    projectId,
    `${websitePath(websiteId)}/competitive-intelligence${suffix}`,
  );
}

export function competitiveQuery(
  path: string,
  params: Record<string, string | number | undefined>,
) {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") values.set(key, String(value));
  }
  return values.size ? `${path}?${values}` : path;
}

export type PageOf<T> = { items: T[]; total: number };

export type EngineContext = {
  country: string;
  language: string;
  engine: "google";
  device: "desktop" | "mobile";
  location?: number | null;
  depth: number;
};

export type TrackingInput = EngineContext & {
  keywordId: string;
  intervalHours: number;
  competitorIds: string[];
  maxCostMicros?: number | null;
};

export type Tracking = TrackingInput & {
  id: string;
  keyword: string;
  enabled: boolean;
  nextRunAt: string | null;
  createdAt: string;
  revision?: number;
  lastErrorCode?: string | null;
};

export type CompetitiveMarkets = {
  countries: { country: string; code: number }[];
  languages: string[];
  locations: { code: number; country: string; name: string }[];
};

export type RankSummary = {
  measured: number;
  found: number;
  buckets: { threshold: number; count: number; unknown: number }[];
};

export type Rank = {
  domain: string;
  position: number | null;
  url: string | null;
};

export type RankObservation = {
  id: string;
  trackingId: string;
  keyword: string;
  position: number | null;
  url: string | null;
  observedAt: string;
  context: EngineContext;
  provider?: string;
  previousPosition: number | null;
  observedDepth?: number | null;
  verifiedDepth?: number | null;
  contextKey?: string;
  rankings: Rank[];
  features: (string | { type: string; position?: number | null })[];
  top: Record<string, number | boolean | null> | null;
};

export type CompetitiveQuote = {
  provider: string;
  estimatedCostMicros: number;
  quoteBinding: string;
  pricingVersion?: string;
  expiresAt?: string;
};

export type CompetitorInput = {
  id?: string;
  domain: string;
  name?: string | null;
  country: string;
  language: string;
  status: "suggested" | "active" | "dismissed";
};

export type Competitor = CompetitorInput & { id: string; createdAt?: string };
export const competitorModes = [
  "discover",
  "keywords",
  "pages",
  "shared",
  "exclusive",
] as const;
export type CompetitorMode = (typeof competitorModes)[number];

export type ResearchInput =
  | { capability: "serpAnalysis"; input: EngineContext & { keyword: string } }
  | {
      capability: "competitorIntelligence";
      input: {
        country: string;
        language: string;
        competitorId?: string;
        mode: CompetitorMode;
        limit: number;
      };
    };

export type CompetitiveRunStatus =
  "queued" | "running" | "succeeded" | "failed" | "uncertain";
export type CompetitiveRun = {
  id: string;
  status: CompetitiveRunStatus;
  capability?: "rankTracking" | ResearchInput["capability"];
  provider?: string;
  observedAt?: string | null;
  createdAt?: string;
  actualCostMicros?: number | null;
  estimatedCostMicros?: number | null;
  errorCode?: string | null;
  result?: unknown;
  insights?: {
    evaluatedTerms: number;
    unmappedContentGapCount: number;
    classification: "provider_exclusive_and_no_active_mapping";
  } | null;
  comparison?:
    | {
        kind: "serp";
        comparedAt: string;
        entered: string[];
        exited: string[];
        moved: { url: string; previousPosition: number; position: number }[];
        featuresAdded: string[];
        featuresRemoved: string[];
      }
    | {
        kind: "competitors";
        comparedAt: string;
        moves: {
          domain: string;
          rankingKeywords: number | null;
          previousRankingKeywords: number | null;
          estimatedTraffic: number | null;
          previousEstimatedTraffic: number | null;
        }[];
      }
    | null;
  input?: unknown;
};

export type SerpItem = {
  type: string;
  absolutePosition: number | null;
  organicPosition: number | null;
  url: string | null;
  domain: string | null;
  title?: string | null;
  contentType?: string | null;
  description?: string | null;
};

export type SerpData = EngineContext & {
  kind: "serp";
  keyword: string;
  observedDepth: number | null;
  verifiedDepth?: number | null;
  competitionDensity?: { organicResults: number; distinctDomains: number };
  pagesFetched: number;
  results: SerpItem[];
  features: string[];
  rankings: Rank[];
  intent: string | null;
  intentEvidence?: { source: string; observedAt: string | null } | null;
  sourceUpdatedAt: string | null;
};

type CompetitorResearchBase = {
  mode: CompetitorMode;
  country: string;
  language: string;
  domain: string | null;
  competitor: string | null;
  limit: number;
  totalCount: number | null;
};

type CoverageMetrics = {
  rankingKeywords: number | null;
  estimatedTraffic: number | null;
  top3: number | null;
  top10: number | null;
  top20: number | null;
  top100: number | null;
};

export type CompetitorData = CompetitorResearchBase &
  (
    | {
        kind: "competitors";
        items: (CoverageMetrics & {
          domain: string;
          sharedKeywords: number | null;
          averagePosition: number | null;
        })[];
      }
    | {
        kind: "keywords";
        items: {
          keyword: string;
          searchVolume: number | null;
          intent: string | null;
          ownPosition: number | null;
          ownUrl: string | null;
          competitorPosition: number | null;
          competitorUrl: string | null;
          sourceUpdatedAt: string | null;
        }[];
      }
    | { kind: "pages"; items: (CoverageMetrics & { url: string })[] }
  );

export type InventorySource = { source: string; observedAt: string | null };
export type InventoryKeyword = {
  id: string;
  keyword: string;
  country: string;
  language: string;
  role: "primary" | "secondary";
  clusterId: string | null;
};

export type InventoryItem = {
  url: string;
  sources: InventorySource[];
  canonicalUrl: string | null;
  redirectUrl: string | null;
  httpStatus: number | null;
  language: string | null;
  hreflang: { language: string; url: string | null }[];
  indexStatus: string | null;
  pageType: string | null;
  title: string | null;
  description: string | null;
  headings: { level: number; text: string }[];
  keywords: InventoryKeyword[];
  internalLinks: string[];
  observedAt: string | null;
  noindex?: boolean | null;
  searchConsole?: {
    clicks: number;
    impressions: number;
    ctr: number | null;
    averagePosition: number | null;
    observedAt: string;
    period: { startDate: string; endDate: string } | null;
  } | null;
  lastPublishedAt?: string | null;
};

export type ContentCoverage = {
  partial?: boolean;
  candidates?: number;
  comparableSerps?: number;
};
export type InventoryPage = PageOf<InventoryItem> & {
  coverage?: ContentCoverage;
};
export type InventoryDetail = {
  item: InventoryItem;
  history?: PageOf<RankObservation>;
};

export type ClusterSuggestion = {
  id: string;
  method: string;
  keywordIds: string[];
  suggestedClusterId: string | null;
  keywords: {
    id: string;
    keyword: string;
    country: string;
    language: string;
    clusterId: string | null;
    intent: string | null;
  }[];
  score: number | null;
  signals: { kind: string; score: number | null; details: unknown }[];
  potential: { observedKeywords: number; averageScore: number | null };
  mappedUrls: string[];
  missingLandingPage: boolean;
  topicOverlap?: boolean;
};

export type PageRecommendation = {
  id?: string;
  key?: string;
  url: string | null;
  category: string;
  priority: "low" | "medium" | "high" | string;
  source: string;
  message: string;
  evidence: Record<string, unknown> | string[];
  observedAt?: string | null;
};
