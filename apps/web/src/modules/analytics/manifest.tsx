import { Code, Globe, ShieldCheck } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { AnalyticsAdministration } from "./admin";
import { analyticsText } from "./labels";
const label = (key: "sites" | "tracking" | "privacy") => ({
  en: analyticsText("en")[key],
  de: analyticsText("de")[key],
});
export const analyticsWeb: WebModule = {
  id: "analytics",
  optIn: true,
  groupOrder: 15,
  displayName: { en: "Analytics", de: "Analytics" },
  description: { en: analyticsText("en").intro, de: analyticsText("de").intro },
  views: [
    {
      key: "analytics-sites",
      path: "",
      component: AnalyticsAdministration,
      nav: { label: label("sites"), icon: Globe, order: 0 },
    },
    {
      key: "analytics-tracking",
      path: "tracking",
      component: () => <AnalyticsAdministration mode="tracking" />,
      nav: { label: label("tracking"), icon: Code, order: 10 },
    },
    {
      key: "analytics-privacy",
      path: "privacy",
      component: () => <AnalyticsAdministration mode="privacy" />,
      nav: { label: label("privacy"), icon: ShieldCheck, order: 20 },
    },
  ],
};
