import {
  BookOpenCheck,
  ExternalLink,
  Sparkles,
  Star,
  Settings,
  ShieldCheck,
  CalendarClock,
  ChartColumnIncreasing,
  NotebookPen,
  Target,
  ChartNoAxesCombined,
  ChartNoAxesColumnIncreasing,
  Network,
  ScanLine,
  Telescope,
  UsersRound,
  LayoutList,
  ListFilter,
  CircleDollarSign,
  KeyRound,
  Plug,
  TrendingUp,
  ClipboardCheck,
  FileSearch,
  FileText,
  Files,
  ListChecks,
  ScanSearch,
  Search,
  Waypoints,
} from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { seoViews, seoIntelligenceText } from "./workspace-labels";
import { SeoManagement } from "./manage";
import { SeoOverviewPage } from "./overview";
import {
  SeoAuditsPage,
  SeoRecommendationsPage,
  SeoSavedReportsPage,
  SeoPagesPage,
} from "./records";
import {
  SeoIndexingPage,
  SeoKeywordsPage,
  SeoSearchPage,
  SeoSitemapsPage,
} from "./search-reports";
import { SeoSettingsPage } from "./settings";
import {
  SeoKeywordFavoritesPage,
  SeoKeywordManagementPage,
} from "./keyword-management";
import { SeoKeywordResearchPage } from "./keyword-research";
import {
  SeoKeywordCostsPage,
  SeoKeywordProvidersPage,
} from "./keyword-operations";
import { SeoKeywordTrendsPage } from "./keyword-trends";
import { keywordViews } from "./keyword-labels";
import { SeoGoalsPage } from "./strategy-goals";
import {
  SeoContentBriefingsPage,
  SeoContentStrategyPage,
} from "./strategy-content";
import { SeoAnalyticsPage } from "./strategy-analytics";
import { SeoMeasuresPage } from "./strategy-measures";
import { SeoAutomationPage } from "./strategy-automation";
import { seoDashboardContributions } from "./dashboard-widgets";
import { seoStrategyActionRequests } from "./strategy-approvals";
import { strategyViews } from "./strategy-labels";
import { seoText } from "./labels";
import { competitiveViews } from "./competitive-labels";
import { SeoRankTrackingPage } from "./competitive-tracking";
import {
  SeoCompetitiveGapsPage,
  SeoCompetitorsPage,
  SeoSerpAnalysisPage,
} from "./competitive-research";
import {
  SeoCompetitiveClustersPage,
  SeoCompetitiveInventoryPage,
  SeoCompetitiveRecommendationsPage,
} from "./competitive-content";

import { advancedViews, seoNavigation } from "./advanced-labels";
import {
  SeoAdvancedSettingsPage,
  SeoEntitlementsPage,
} from "./advanced-settings";
import { SeoBacklinksPage } from "./advanced-backlinks";
import { SeoGeoPage } from "./advanced-geo";
import { SeoAdvancedInsightsPage } from "./advanced-insights";

export const seoWeb: WebModule = {
  id: "seo",
  optIn: true,
  displayName: { en: "SEO", de: "SEO" },
  description: { en: seoText("en").intro, de: seoText("de").intro },
  groupOrder: 14,
  homeWidgets: seoDashboardContributions,
  actionRequests: seoStrategyActionRequests,
  views: [
    {
      key: "seo",
      path: "",
      component: SeoOverviewPage,
      nav: {
        label: advancedViews.dashboard,
        icon: ChartNoAxesCombined,
        order: 0,
      },
    },
    {
      key: "seo-favorites",
      path: "favorites",
      component: SeoKeywordFavoritesPage,
      nav: { label: advancedViews.favorites, icon: Star, order: 1 },
    },
    {
      key: "seo-backlinks",
      path: "backlinks",
      component: SeoBacklinksPage,
      nav: {
        label: advancedViews.backlinks,
        icon: ExternalLink,
        order: 124,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-ai-visibility",
      path: "ai-visibility",
      component: SeoGeoPage,
      nav: {
        label: advancedViews.geo,
        icon: Sparkles,
        order: 125,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-geo",
      path: "geo",
      component: SeoGeoPage,
      navKey: "seo-ai-visibility",
      title: advancedViews.geo,
    },
    {
      key: "seo-content-briefings",
      path: "content-briefings",
      component: SeoContentBriefingsPage,
      nav: {
        label: advancedViews.briefs,
        icon: FileText,
        order: 203,
        section: seoNavigation.content,
      },
    },
    {
      key: "seo-licensing",
      path: "licensing",
      component: SeoEntitlementsPage,
      nav: {
        label: advancedViews.licensing,
        icon: ShieldCheck,
        order: 503,
        section: seoNavigation.settings,
      },
    },
    {
      key: "seo-settings",
      path: "settings",
      component: SeoAdvancedSettingsPage,
      nav: {
        label: advancedViews.settings,
        icon: Settings,
        order: 500,
        section: seoNavigation.settings,
      },
    },
    {
      key: "seo-advanced-insights",
      path: "advanced-insights",
      component: SeoAdvancedInsightsPage,
      nav: {
        label: advancedViews.insights,
        icon: ListChecks,
        order: 406,
        section: seoNavigation.measures,
      },
    },
    {
      key: "seo-goals",
      path: "goals",
      component: SeoGoalsPage,
      nav: {
        label: strategyViews.goals,
        icon: Target,
        order: 403,
        section: seoNavigation.measures,
      },
    },
    {
      key: "seo-content-strategy",
      path: "content",
      component: SeoContentStrategyPage,
      nav: {
        label: strategyViews.content,
        icon: NotebookPen,
        order: 202,
        section: seoNavigation.content,
      },
    },
    {
      key: "seo-analytics",
      path: "analytics",
      component: SeoAnalyticsPage,
      nav: {
        label: strategyViews.analytics,
        icon: ChartColumnIncreasing,
        order: 127,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-measures",
      path: "measures",
      component: SeoMeasuresPage,
      nav: {
        label: strategyViews.measures,
        icon: ClipboardCheck,
        order: 404,
        section: seoNavigation.measures,
      },
    },
    {
      key: "seo-automation",
      path: "automations",
      component: SeoAutomationPage,
      nav: {
        label: strategyViews.automation,
        icon: CalendarClock,
        order: 504,
        section: seoNavigation.settings,
      },
    },
    {
      key: "seo-keyword-research",
      path: "keyword-research",
      component: SeoKeywordResearchPage,
      nav: {
        label: keywordViews.research,
        icon: KeyRound,
        order: 101,
        section: seoNavigation.research,
      },
    },
    {
      key: "seo-keyword-management",
      path: "keyword-management",
      component: SeoKeywordManagementPage,
      nav: {
        label: keywordViews.management,
        icon: BookOpenCheck,
        order: 102,
        section: seoNavigation.research,
      },
    },
    {
      key: "seo-keyword-trends",
      path: "keyword-trends",
      component: SeoKeywordTrendsPage,
      nav: {
        label: keywordViews.trends,
        icon: TrendingUp,
        order: 103,
        section: seoNavigation.research,
      },
    },
    {
      key: "seo-rank-tracking",
      path: "rank-tracking",
      component: SeoRankTrackingPage,
      nav: {
        label: competitiveViews.tracking,
        icon: ChartNoAxesColumnIncreasing,
        order: 122,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-serp-analysis",
      path: "serp-analysis",
      component: SeoSerpAnalysisPage,
      nav: {
        label: competitiveViews.serp,
        icon: Telescope,
        order: 128,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-competitors",
      path: "competitors",
      component: SeoCompetitorsPage,
      nav: {
        label: competitiveViews.competitors,
        icon: UsersRound,
        order: 123,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-keyword-gaps",
      path: "keyword-gaps",
      component: SeoCompetitiveGapsPage,
      nav: {
        label: competitiveViews.gaps,
        icon: ScanLine,
        order: 129,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-topic-clusters",
      path: "clusters",
      component: SeoCompetitiveClustersPage,
      nav: {
        label: competitiveViews.clusters,
        icon: Network,
        order: 104,
        section: seoNavigation.research,
      },
    },
    {
      key: "seo-landing-pages",
      path: "landing-pages",
      component: SeoCompetitiveInventoryPage,
      nav: {
        label: competitiveViews.inventory,
        icon: LayoutList,
        order: 201,
        section: seoNavigation.content,
      },
    },
    {
      key: "seo-page-recommendations",
      path: "page-recommendations",
      component: SeoCompetitiveRecommendationsPage,
      nav: {
        label: competitiveViews.recommendations,
        icon: ListFilter,
        order: 402,
        section: seoNavigation.measures,
      },
    },
    {
      key: "seo-search-performance",
      path: "search-performance",
      component: SeoSearchPage,
      nav: {
        label: seoViews.search_performance,
        icon: Search,
        order: 121,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-keywords",
      path: "keywords",
      component: SeoKeywordsPage,
      nav: {
        label: { en: "Search queries", de: "Suchanfragen" },
        icon: FileSearch,
        order: 130,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-pages",
      path: "pages",
      component: SeoPagesPage,
      nav: {
        label: { en: "Page performance", de: "Seitenleistung" },
        icon: Files,
        order: 131,
        section: seoNavigation.visibility,
      },
    },
    {
      key: "seo-indexing",
      path: "indexing",
      component: SeoIndexingPage,
      nav: {
        label: seoViews.indexing,
        icon: ClipboardCheck,
        order: 302,
        section: seoNavigation.technical,
      },
    },
    {
      key: "seo-sitemaps",
      path: "sitemaps",
      component: SeoSitemapsPage,
      nav: {
        label: seoViews.sitemaps,
        icon: Waypoints,
        order: 303,
        section: seoNavigation.technical,
      },
    },
    {
      key: "seo-audits",
      path: "audits",
      component: SeoAuditsPage,
      nav: {
        label: seoViews.audit,
        icon: ScanSearch,
        order: 301,
        section: seoNavigation.technical,
      },
    },
    {
      key: "seo-recommendations",
      path: "recommendations",
      component: SeoRecommendationsPage,
      nav: {
        label: seoViews.recommendations,
        icon: ListChecks,
        order: 401,
        section: seoNavigation.measures,
      },
    },
    {
      key: "seo-reports",
      path: "reports",
      component: SeoSavedReportsPage,
      nav: {
        label: seoViews.reports,
        icon: FileText,
        order: 405,
        section: seoNavigation.measures,
      },
    },
    {
      key: "seo-keyword-providers",
      path: "providers",
      component: SeoKeywordProvidersPage,
      nav: {
        label: keywordViews.providers,
        icon: Plug,
        order: 501,
        section: seoNavigation.settings,
      },
    },
    {
      key: "seo-keyword-costs",
      path: "costs",
      component: SeoKeywordCostsPage,
      nav: {
        label: keywordViews.costs,
        icon: CircleDollarSign,
        order: 502,
        section: seoNavigation.settings,
      },
    },
  ],
  integrations: [
    {
      id: "licensing",
      label: advancedViews.licensing,
      description: {
        en: "Review the active SEO plan and its effective project limits.",
        de: "Prüfe den aktiven SEO-Tarif und die wirksamen Projektlimits.",
      },
      order: 20,
      ownHead: true,
      component: SeoEntitlementsPage,
    },
    {
      id: "search-console",
      label: { en: seoText("en").manage, de: seoText("de").manage },
      description: {
        en: seoText("en").manageDescription,
        de: seoText("de").manageDescription,
      },
      order: 0,
      providers: ["seo.account.google-search-console"],
      ownHead: true,
      component: SeoManagement,
    },
    {
      id: "automation",
      label: {
        en: seoIntelligenceText("en").settings,
        de: seoIntelligenceText("de").settings,
      },
      description: {
        en: seoIntelligenceText("en").settingsDescription,
        de: seoIntelligenceText("de").settingsDescription,
      },
      order: 10,
      ownHead: true,
      component: SeoSettingsPage,
    },
  ],
};
