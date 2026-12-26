import {
  Activity,
  BarChart3,
  Code,
  DoorClosed,
  DoorOpen,
  FileBarChart,
  Globe,
  LayoutDashboard,
  Link2,
  Monitor,
  Search,
  Share2,
  ShieldCheck,
  Target,
  Users,
} from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { AnalyticsConversionConfiguration } from "./conversion-config";
import { AnalyticsAttribution } from "./attribution";
import { AnalyticsDataQuality } from "./data-quality";
import { AnalyticsProviderComparison } from "./provider-comparison";
import { assessmentText } from "./assessment-labels";
import { AnalyticsImports } from "./imports";
import { AnalyticsAdministration } from "./admin";
import { analyticsText } from "./labels";
import { reportText } from "./report-labels";
import { AnalyticsReportPage, type ReportView } from "./reports";
import { analyticsDashboardContributions } from "./widgets";
const label = (key: "sites" | "tracking" | "privacy") => ({
  en: analyticsText("en")[key],
  de: analyticsText("de")[key],
});
const reportLabel = (key: keyof ReturnType<typeof reportText>) => ({
  en: reportText("en")[key],
  de: reportText("de")[key],
});
const group = (
  id: "visitorGroup" | "behaviorGroup" | "acquisitionGroup" | "adminGroup",
) => ({ id, label: reportLabel(id) });
const reports: Array<{
  view: ReportView;
  path: string;
  icon: typeof Globe;
  section?: ReturnType<typeof group>;
}> = [
  { view: "dashboard", path: "", icon: LayoutDashboard },
  { view: "realtime", path: "realtime", icon: Activity },
  {
    view: "visitors",
    path: "visitors",
    icon: Users,
    section: group("visitorGroup"),
  },
  {
    view: "countries",
    path: "countries",
    icon: Globe,
    section: group("visitorGroup"),
  },
  {
    view: "devices",
    path: "devices",
    icon: Monitor,
    section: group("visitorGroup"),
  },
  {
    view: "pages",
    path: "pages",
    icon: BarChart3,
    section: group("behaviorGroup"),
  },
  {
    view: "entries",
    path: "entries",
    icon: DoorOpen,
    section: group("behaviorGroup"),
  },
  {
    view: "exits",
    path: "exits",
    icon: DoorClosed,
    section: group("behaviorGroup"),
  },
  {
    view: "events",
    path: "events",
    icon: Activity,
    section: group("behaviorGroup"),
  },
  {
    view: "sources",
    path: "sources",
    icon: Link2,
    section: group("acquisitionGroup"),
  },
  {
    view: "search",
    path: "search",
    icon: Search,
    section: group("acquisitionGroup"),
  },
  {
    view: "referrers",
    path: "referrers",
    icon: Link2,
    section: group("acquisitionGroup"),
  },
  {
    view: "social",
    path: "social",
    icon: Share2,
    section: group("acquisitionGroup"),
  },
  {
    view: "campaigns",
    path: "campaigns",
    icon: Target,
    section: group("acquisitionGroup"),
  },
  { view: "conversions", path: "conversions", icon: Target },
  { view: "funnels", path: "funnels", icon: Target },
  { view: "reports", path: "reports", icon: FileBarChart },
];
export const analyticsWeb: WebModule = {
  id: "analytics",
  optIn: true,
  groupOrder: 15,
  displayName: { en: "Analytics", de: "Analytics" },
  description: { en: analyticsText("en").intro, de: analyticsText("de").intro },
  homeWidgets: analyticsDashboardContributions,
  views: [
    ...reports.map(({ view, path, icon, section }, index) => ({
      key: `analytics-${view}`,
      path,
      component: () => <AnalyticsReportPage view={view} />,
      nav: { label: reportLabel(view), icon, section, order: index * 10 },
    })),
    {
      key: "analytics-attribution",
      path: "attribution",
      component: AnalyticsAttribution,
      nav: {
        label: { en: "Attribution", de: "Attribution" },
        icon: Target,
        section: group("acquisitionGroup"),
        order: 131,
      },
    },
    {
      key: "analytics-data-quality",
      path: "data-quality",
      component: AnalyticsDataQuality,
      nav: {
        label: { en: assessmentText("en").quality, de: assessmentText("de").quality },
        icon: ShieldCheck,
        order: 171,
      },
    },
    {
      key: "analytics-provider-comparison",
      path: "provider-comparison",
      component: AnalyticsProviderComparison,
      nav: {
        label: { en: assessmentText("en").comparison, de: assessmentText("de").comparison },
        icon: FileBarChart,
        order: 172,
      },
    },
    {
      key: "analytics-goals",
      path: "goals",
      component: AnalyticsConversionConfiguration,
      nav: {
        label: { en: "Goals and funnels", de: "Ziele und Funnels" },
        icon: Target,
        section: group("adminGroup"),
        order: 190,
      },
    },
    {
      key: "analytics-sites",
      path: "sites",
      component: AnalyticsAdministration,
      nav: {
        label: label("sites"),
        icon: Globe,
        section: group("adminGroup"),
        order: 200,
      },
    },
    {
      key: "analytics-tracking",
      path: "tracking",
      component: () => <AnalyticsAdministration mode="tracking" />,
      nav: {
        label: label("tracking"),
        icon: Code,
        section: group("adminGroup"),
        order: 210,
      },
    },
    {
      key: "analytics-privacy",
      path: "privacy",
      component: () => <AnalyticsAdministration mode="privacy" />,
      nav: {
        label: label("privacy"),
        icon: ShieldCheck,
        section: group("adminGroup"),
        order: 220,
      },
    },
    {
      key: "analytics-imports",
      path: "imports",
      component: AnalyticsImports,
      nav: {
        label: reportLabel("imports"),
        icon: FileBarChart,
        section: group("adminGroup"),
        order: 240,
      },
    },
    {
      key: "analytics-retention",
      path: "retention",
      component: () => <AnalyticsAdministration mode="privacy" />,
      nav: {
        label: reportLabel("retention"),
        icon: ShieldCheck,
        section: group("adminGroup"),
        order: 230,
      },
    },
  ],
};
