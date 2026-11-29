import {
  ChartNoAxesCombined,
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
import { seoText } from "./labels";

export const seoWeb: WebModule = {
  id: "seo",
  optIn: true,
  displayName: { en: "SEO", de: "SEO" },
  description: { en: seoText("en").intro, de: seoText("de").intro },
  groupOrder: 14,
  views: [
    {
      key: "seo",
      path: "",
      component: SeoOverviewPage,
      nav: { label: seoViews.overview, icon: ChartNoAxesCombined, order: 0 },
    },
    {
      key: "seo-search-performance",
      path: "search-performance",
      component: SeoSearchPage,
      nav: { label: seoViews.search_performance, icon: Search, order: 10 },
    },
    {
      key: "seo-keywords",
      path: "keywords",
      component: SeoKeywordsPage,
      nav: { label: seoViews.keywords, icon: FileSearch, order: 20 },
    },
    {
      key: "seo-pages",
      path: "pages",
      component: SeoPagesPage,
      nav: { label: seoViews.pages, icon: Files, order: 30 },
    },
    {
      key: "seo-indexing",
      path: "indexing",
      component: SeoIndexingPage,
      nav: { label: seoViews.indexing, icon: ClipboardCheck, order: 40 },
    },
    {
      key: "seo-sitemaps",
      path: "sitemaps",
      component: SeoSitemapsPage,
      nav: { label: seoViews.sitemaps, icon: Waypoints, order: 50 },
    },
    {
      key: "seo-audits",
      path: "audits",
      component: SeoAuditsPage,
      nav: { label: seoViews.audit, icon: ScanSearch, order: 60 },
    },
    {
      key: "seo-recommendations",
      path: "recommendations",
      component: SeoRecommendationsPage,
      nav: { label: seoViews.recommendations, icon: ListChecks, order: 70 },
    },
    {
      key: "seo-reports",
      path: "reports",
      component: SeoSavedReportsPage,
      nav: { label: seoViews.reports, icon: FileText, order: 80 },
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
