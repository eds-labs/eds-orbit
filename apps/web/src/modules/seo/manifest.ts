import {
  BookOpenCheck,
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
import { SeoKeywordManagementPage } from "./keyword-management";
import { SeoKeywordResearchPage } from "./keyword-research";
import {
  SeoKeywordCostsPage,
  SeoKeywordProvidersPage,
} from "./keyword-operations";
import { SeoKeywordTrendsPage } from "./keyword-trends";
import { keywordViews, seoSections } from "./keyword-labels";
import { SeoGoalsPage } from "./strategy-goals";
import { SeoContentStrategyPage } from "./strategy-content";
import { SeoAnalyticsPage } from "./strategy-analytics";
import { SeoMeasuresPage } from "./strategy-measures";
import { SeoAutomationPage } from "./strategy-automation";
import { seoDashboardContributions } from "./dashboard-widgets";
import { seoStrategyActionRequests } from "./strategy-approvals";
import { strategyNav, strategyViews } from "./strategy-labels";
import { seoText } from "./labels";
import { competitiveNav, competitiveViews } from "./competitive-labels";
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
      nav: { label: seoViews.overview, icon: ChartNoAxesCombined, order: 0 },
    },
    {
      key: "seo-goals",
      path: "goals",
      component: SeoGoalsPage,
      nav: {
        label: strategyViews.goals,
        icon: Target,
        order: 11,
        section: strategyNav,
      },
    },
    {
      key: "seo-content-strategy",
      path: "content",
      component: SeoContentStrategyPage,
      nav: {
        label: strategyViews.content,
        icon: NotebookPen,
        order: 12,
        section: strategyNav,
      },
    },
    {
      key: "seo-analytics",
      path: "analytics",
      component: SeoAnalyticsPage,
      nav: {
        label: strategyViews.analytics,
        icon: ChartColumnIncreasing,
        order: 13,
        section: strategyNav,
      },
    },
    {
      key: "seo-measures",
      path: "measures",
      component: SeoMeasuresPage,
      nav: {
        label: strategyViews.measures,
        icon: ClipboardCheck,
        order: 14,
        section: strategyNav,
      },
    },
    {
      key: "seo-automation",
      path: "automations",
      component: SeoAutomationPage,
      nav: {
        label: strategyViews.automation,
        icon: CalendarClock,
        order: 15,
        section: strategyNav,
      },
    },
    {
      key: "seo-keyword-research",
      path: "keyword-research",
      component: SeoKeywordResearchPage,
      nav: {
        label: keywordViews.research,
        icon: KeyRound,
        order: 2,
        section: seoSections.keywords,
      },
    },
    {
      key: "seo-keyword-management",
      path: "keyword-management",
      component: SeoKeywordManagementPage,
      nav: {
        label: keywordViews.management,
        icon: BookOpenCheck,
        order: 4,
        section: seoSections.keywords,
      },
    },
    {
      key: "seo-keyword-trends",
      path: "keyword-trends",
      component: SeoKeywordTrendsPage,
      nav: {
        label: keywordViews.trends,
        icon: TrendingUp,
        order: 6,
        section: seoSections.keywords,
      },
    },
    {
      key: "seo-rank-tracking",
      path: "rank-tracking",
      component: SeoRankTrackingPage,
      nav: {
        label: competitiveViews.tracking,
        icon: ChartNoAxesColumnIncreasing,
        order: 31,
        section: competitiveNav,
      },
    },
    {
      key: "seo-serp-analysis",
      path: "serp-analysis",
      component: SeoSerpAnalysisPage,
      nav: {
        label: competitiveViews.serp,
        icon: Telescope,
        order: 32,
        section: competitiveNav,
      },
    },
    {
      key: "seo-competitors",
      path: "competitors",
      component: SeoCompetitorsPage,
      nav: {
        label: competitiveViews.competitors,
        icon: UsersRound,
        order: 33,
        section: competitiveNav,
      },
    },
    {
      key: "seo-keyword-gaps",
      path: "keyword-gaps",
      component: SeoCompetitiveGapsPage,
      nav: {
        label: competitiveViews.gaps,
        icon: ScanLine,
        order: 34,
        section: competitiveNav,
      },
    },
    {
      key: "seo-topic-clusters",
      path: "clusters",
      component: SeoCompetitiveClustersPage,
      nav: {
        label: competitiveViews.clusters,
        icon: Network,
        order: 7,
        section: seoSections.keywords,
      },
    },
    {
      key: "seo-landing-pages",
      path: "landing-pages",
      component: SeoCompetitiveInventoryPage,
      nav: {
        label: competitiveViews.inventory,
        icon: LayoutList,
        order: 61,
        section: seoSections.optimization,
      },
    },
    {
      key: "seo-page-recommendations",
      path: "page-recommendations",
      component: SeoCompetitiveRecommendationsPage,
      nav: {
        label: competitiveViews.recommendations,
        icon: ListFilter,
        order: 71,
        section: seoSections.optimization,
      },
    },
    {
      key: "seo-search-performance",
      path: "search-performance",
      component: SeoSearchPage,
      nav: {
        label: seoViews.search_performance,
        icon: Search,
        order: 10,
        section: seoSections.search,
      },
    },
    {
      key: "seo-keywords",
      path: "keywords",
      component: SeoKeywordsPage,
      nav: {
        label: seoViews.keywords,
        icon: FileSearch,
        order: 20,
        section: seoSections.search,
      },
    },
    {
      key: "seo-pages",
      path: "pages",
      component: SeoPagesPage,
      nav: {
        label: seoViews.pages,
        icon: Files,
        order: 30,
        section: seoSections.search,
      },
    },
    {
      key: "seo-indexing",
      path: "indexing",
      component: SeoIndexingPage,
      nav: {
        label: seoViews.indexing,
        icon: ClipboardCheck,
        order: 40,
        section: seoSections.optimization,
      },
    },
    {
      key: "seo-sitemaps",
      path: "sitemaps",
      component: SeoSitemapsPage,
      nav: {
        label: seoViews.sitemaps,
        icon: Waypoints,
        order: 50,
        section: seoSections.optimization,
      },
    },
    {
      key: "seo-audits",
      path: "audits",
      component: SeoAuditsPage,
      nav: {
        label: seoViews.audit,
        icon: ScanSearch,
        order: 60,
        section: seoSections.optimization,
      },
    },
    {
      key: "seo-recommendations",
      path: "recommendations",
      component: SeoRecommendationsPage,
      nav: {
        label: seoViews.recommendations,
        icon: ListChecks,
        order: 70,
        section: seoSections.optimization,
      },
    },
    {
      key: "seo-reports",
      path: "reports",
      component: SeoSavedReportsPage,
      nav: {
        label: seoViews.reports,
        icon: FileText,
        order: 80,
        section: seoSections.operations,
      },
    },
    {
      key: "seo-keyword-providers",
      path: "providers",
      component: SeoKeywordProvidersPage,
      nav: {
        label: keywordViews.providers,
        icon: Plug,
        order: 90,
        section: seoSections.operations,
      },
    },
    {
      key: "seo-keyword-costs",
      path: "costs",
      component: SeoKeywordCostsPage,
      nav: {
        label: keywordViews.costs,
        icon: CircleDollarSign,
        order: 100,
        section: seoSections.operations,
      },
    },
  ],
  integrations: [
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
