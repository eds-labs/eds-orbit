import { Cable, LayoutDashboard, ShoppingBag, Store } from "lucide-react";
import { commerceWorkspaceViews } from "../../../../../packages/module-contracts/src/erp-navigation";
import type { WebModule } from "@/platform/shell/types";
import { CommerceAccounts, CommerceChannels, CommerceInstallations, CommerceOverview } from "./workspace";

const viewComponents = {
  "commerce-overview": { component: CommerceOverview, icon: LayoutDashboard },
  "commerce-channels": { component: CommerceChannels, icon: Store },
  "commerce-accounts": { component: CommerceAccounts, icon: ShoppingBag },
  "commerce-installations": { component: CommerceInstallations, icon: Cable },
};

export const commerceWeb: WebModule = {
  id: "commerce",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Commerce", de: "E-Commerce" },
  description: { en: "Connector installations, platform accounts and sales channels.", de: "Connector-Installationen, Plattformkonten und Verkaufskanäle." },
  views: commerceWorkspaceViews.map(({ id, path, label }, index) => ({
    key: id, path, component: viewComponents[id].component,
    nav: { label, icon: viewComponents[id].icon, order: 10 * index },
  })),
};
