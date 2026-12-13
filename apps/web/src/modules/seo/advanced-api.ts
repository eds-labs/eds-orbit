import { seoPath, websitePath } from "./api";

export type SeoTier = "basic" | "professional" | "advanced";

export type SeoEntitlements = {
  tier: SeoTier;
  professional: boolean;
  advanced: boolean;
  limits: {
    websites: number | null;
    keywords: number | null;
    trackedKeywords: number | null;
    minTrackingIntervalHours: number | null;
    competitors: number | null;
    providerMonthlyMicros: number | null;
    geoSamplesPerMonth: number | null;
    retentionDays: number | null;
  };
};

export const seoEntitlementsPath = (projectId: string) =>
  seoPath(projectId, "/entitlements");

export const backlinkPath = (
  projectId: string,
  websiteId: string,
  suffix = "",
) => seoPath(projectId, `${websitePath(websiteId)}/backlinks${suffix}`);

export const geoPath = (projectId: string, websiteId: string, suffix = "") =>
  seoPath(projectId, `${websitePath(websiteId)}/geo${suffix}`);

export const advancedPath = (
  projectId: string,
  websiteId: string,
  suffix = "",
) => seoPath(projectId, `${websitePath(websiteId)}/advanced${suffix}`);

export type AdvancedCapability = "backlinkIntelligence" | "aiSearchVisibility";
export type AdvancedPage<T> = { items: T[]; total: number };

export type AdvancedQuote = {
  provider: string;
  pricingVersion?: string;
  estimatedCostMicros: number;
  quoteBinding: string;
  review?: Record<string, unknown>;
};

export type AdvancedRunStatus =
  "queued" | "running" | "succeeded" | "failed" | "uncertain";
export type AdvancedRun<T = unknown> = {
  id: string;
  provider?: string;
  capability?: AdvancedCapability;
  status: AdvancedRunStatus;
  createdAt?: string;
  finishedAt?: string | null;
  observedAt?: string | null;
  estimatedCostMicros?: number | null;
  actualCostMicros?: number | null;
  errorCode?: string | null;
  input?: unknown;
  result?: T | null;
};

export type AdvancedRequest<I extends object> = {
  capability: AdvancedCapability;
  input: I;
};

export const backlinkModes = ["links", "domains", "history", "gap"] as const;
export type BacklinkMode = (typeof backlinkModes)[number];
export type BacklinkState = "all" | "new" | "lost";

export type BacklinkInput = {
  mode: BacklinkMode;
  competitorId?: string;
  page?: string;
  state?: BacklinkState;
  days?: 30 | 90 | 180;
  limit?: number;
};

export type BacklinkRow = {
  sourceUrl: string;
  targetUrl: string;
  sourceDomain: string;
  anchor: string | null;
  attributes: string[];
  doFollow?: boolean | null;
  isNew?: boolean | null;
  isLost?: boolean | null;
  isBroken?: boolean | null;
  targetStatus?: number | null;
  firstSeen?: string | null;
  lastSeen?: string | null;
  rank?: number | null;
  sourceDomainRank?: number | null;
  spamScore?: number | null;
};

export type BacklinkDomain = {
  domain: string;
  backlinks: number | null;
  rank?: number | null;
  spamScore?: number | null;
};

export type BacklinkHistory = {
  date: string;
  backlinks: number | null;
  referringDomains: number | null;
  newBacklinks?: number | null;
  lostBacklinks?: number | null;
  newReferringDomains?: number | null;
  lostReferringDomains?: number | null;
};

export type BacklinkOpportunity = {
  key: string;
  kind: "reclaim" | "review_target" | "partner";
  priority: "high" | "medium" | "low";
  domain: string;
  sourceUrl?: string | null;
  targetUrl?: string | null;
  evidence?: unknown;
};

export type BacklinkResult = {
  kind: "backlinks";
  mode: BacklinkMode;
  target: string;
  domain: string;
  competitor?: string | null;
  state?: BacklinkState;
  period?: { from: string; to: string } | null;
  source: string;
  observedAt: string;
  totalCount?: number | null;
  returnedCount: number;
  droppedCount?: number;
  coverage: "bounded" | "complete" | "no_data";
  links: BacklinkRow[];
  domains: BacklinkDomain[];
  history: BacklinkHistory[];
  opportunities: BacklinkOpportunity[];
};

export type GeoPlatformId =
  | "google_ai_mode"
  | "google_ai_overviews"
  | "chatgpt_search"
  | "perplexity"
  | "microsoft_copilot"
  | "gemini";
export type GeoPlatform = {
  id: GeoPlatformId;
  label: string;
  supported: boolean;
  method: string | null;
  reason?: string | null;
  documentation?: string | null;
  markets?: { country: string; languages: readonly string[] }[];
};

export type GeoEntity = {
  kind: "brand" | "product" | "competitor";
  name: string;
  domain?: string | null;
};

export type GeoPromptInput = {
  question: string;
  groupName: string;
  keywordClusterId: string | null;
  platform: GeoPlatformId;
  country: string;
  language: string;
  entities: GeoEntity[];
  active: boolean;
};

export type GeoPrompt = GeoPromptInput & {
  id: string;
  updatedAt: string;
  createdAt: string;
};

export type GeoCitation = {
  url: string;
  domain: string;
  title?: string | null;
  landingPage: boolean;
  role?: "citation" | "answer_link";
};

export type GeoSample = {
  id: string;
  observedAt: string;
  sampleCount: number;
  quality: "answer" | "no_answer" | "partial" | "unavailable";
  model?: string | null;
  method: string;
  provider: string;
  platform: GeoPlatformId;
  country: string;
  language: string;
  question: string;
  mentions: (GeoEntity & {
    mentioned: boolean | null;
    cited: boolean | null;
  })[];
  citations: GeoCitation[];
  comparisonKey: string;
  sourceUpdatedAt?: string | null;
  limitations?: string[];
};

type GeoCounts = {
  sampleCount: number;
  withGeneratedAnswer: number;
  brandMentionedSamples: number;
  productMentionedSamples: number;
  competitorMentionedSamples: number;
  ownCitedSamples: number;
};

export type GeoSeries = GeoCounts & {
  comparisonKey: string;
  platform: GeoPlatformId;
  country: string;
  language: string;
  question: string;
  model?: string | null;
  periodStart: string;
  periodEnd: string;
  daily: (GeoCounts & { day: string })[];
};

export type GeoHistory = {
  items: GeoSample[];
  series: GeoSeries[];
  retentionDays: number | null;
  total: number;
  truncated?: boolean;
  retentionCutoff?: string | null;
};

export type AdvancedInsight = {
  id: string;
  kind:
    | "reclaim"
    | "review_target"
    | "partner"
    | "citation_gap"
    | "landing_page_gap";
  source: "backlinks" | "geo";
  title: string;
  priority: "low" | "medium" | "high";
  opportunityScore: number;
  landingUrl: string | null;
  geoPromptId: string | null;
  observedAt: string;
  measureId: string | null;
  evidence: {
    code: string;
    researchId: string;
    coverage: string;
    sampleCount?: number;
    domain?: string;
    question?: string;
    locale?: string;
    geography?: string;
  };
};
