import { seoPath, websitePath } from "./api";

export const keywordIntelligencePath = (
  projectId: string,
  websiteId: string,
  suffix = "",
) =>
  seoPath(projectId, `${websitePath(websiteId)}/keyword-intelligence${suffix}`);

export const keywordStages = ["discovered", "selected", "tracked"] as const;
export type KeywordStage = (typeof keywordStages)[number];

export type KeywordLandingPage = {
  url: string;
  role: "primary" | "secondary";
};
export type KeywordInput = {
  keyword: string;
  country: string;
  language: string;
  market: string | null;
  stage: KeywordStage;
  clusterId: string | null;
  landingPages: KeywordLandingPage[];
  intent: string | null;
  businessRelevance: number | null;
  priority: number | null;
  targetPosition: number | null;
  status: "active" | "archived";
  tags: string[];
};
export type KeywordMetrics = {
  searchVolume: number | null;
  cpcUsd: number | null;
  adsCompetition: number | null;
  organicDifficulty: number | null;
  intent: string | null;
  monthlySearchVolumes: { month: string; searchVolume: number | null }[];
  sourceUpdatedAt: string | null;
};
export type KeywordMeasurement = KeywordMetrics & {
  provider: string;
  observedAt: string;
};
export type Opportunity = {
  version: string | number;
  score: number | null;
  complete: boolean;
  factors: { factor: string; weight: number; value: number | null }[];
  trend?: {
    change: number | null;
    direction: "growing" | "declining" | "stable" | null;
    yearOverYear: number | null;
    peakMonths: string[];
  };
  quickWin?: boolean;
  highBusinessPotential?: boolean;
};
export type SearchConsoleVisibility = {
  clicks: number;
  impressions: number;
  averagePosition: number;
  observedAt: string;
  startDate: string | null;
  endDate: string | null;
  marketCoverage: "sitewide";
};
export type Keyword = KeywordInput & {
  id: string;
  latestMeasurement: KeywordMeasurement | null;
  searchConsole: SearchConsoleVisibility | null;
  opportunity: Opportunity | null;
  createdAt: string;
  updatedAt: string;
};
export type KeywordDetail = Keyword & { measurements: KeywordMeasurement[] };
export type KeywordCluster = {
  id: string;
  name: string;
  parentId: string | null;
};
export type KeywordList = { items: Keyword[]; total: number };

export const keywordFields = [
  "keyword",
  "country",
  "language",
  "market",
  "stage",
  "status",
  "intent",
  "businessRelevance",
  "priority",
  "targetPosition",
  "searchVolume",
  "cpcUsd",
  "adsCompetition",
  "organicDifficulty",
  "opportunity",
  "updatedAt",
] as const;
export type KeywordField = (typeof keywordFields)[number];

export const researchCapabilities = [
  "keywordResearch",
  "keywordMetrics",
  "keywordTrends",
] as const;
export type ResearchCapability = (typeof researchCapabilities)[number];
export type ResearchInput = {
  country: string;
  language: string;
  limit: number;
  capability: ResearchCapability;
  source:
    | { type: "keywords"; keywords: string[] }
    | { type: "domain"; domain: string }
    | { type: "url"; url: string }
    | { type: "searchConsole" };
};
export type ResearchEstimate = {
  provider: string;
  estimatedCostMicros: number;
  quoteBinding: string | null;
  capability: ResearchCapability;
};
export type ResearchStatus =
  "queued" | "running" | "succeeded" | "failed" | "uncertain";
export type ResearchResult = {
  id: string | null;
  status: ResearchStatus;
  items: ({
    keyword: string;
    searchConsole?: {
      clicks: number;
      impressions: number;
      averagePosition: number;
    };
  } & KeywordMetrics)[];
  country: string | null;
  language: string | null;
  provider: string;
  observedAt: string | null;
  errorCode: string | null;
  adoptable: boolean;
  searchedPeriod?: string | null;
};

export type KeywordResearchHistory = {
  items: {
    id: string;
    status: ResearchStatus;
    provider: string;
    capability: ResearchCapability;
    country: string | null;
    language: string | null;
    createdAt: string;
    observedAt: string | null;
    errorCode: string | null;
    hasRetainedResults: boolean;
    resultCount: number;
    sourceLabel: string | null;
  }[];
  total: number;
};

export type KeywordProvider = {
  id: string;
  enabled: boolean;
  connected: boolean;
  capabilities: string[];
  markets?: { country: string; languages: string[] }[];
};
export type BudgetLevel = "organization" | "project" | "website";
export type Budget = {
  level: BudgetLevel;
  limitMicros: number | null;
  usedMicros: number;
  reservedMicros: number;
  settledMicros: number;
  thresholdReached: boolean;
};
export type CostEntry = {
  id: string;
  provider: string;
  capability: string;
  status: string;
  estimatedCostMicros: number;
  actualCostMicros: number | null;
  budgetMonth: string | null;
  errorCode?: string | null;
  createdAt: string;
};
export type KeywordCosts = {
  month: string;
  budgets: Budget[];
  summary: {
    provider: string;
    capability: string;
    settledMicros: number;
    reservedMicros: number;
    requests: number;
  }[];
  items: CostEntry[];
  total: number;
};
