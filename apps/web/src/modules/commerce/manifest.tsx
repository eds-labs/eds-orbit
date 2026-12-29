import { Cable, ClipboardList, FolderTree, ListFilter, LayoutDashboard, Package, ShoppingBag, Store } from "lucide-react";
import { commerceWorkspaceViews } from "../../../../../packages/module-contracts/src/erp-navigation";
import type { WebModule } from "@/platform/shell/types";
import { CommerceLifecycle } from "./lifecycle";
import { CommerceOrderImports } from "./order-imports";
import { CommercePricing } from "./pricing";
import { CommerceCatalog } from "./catalog";
import { CommerceAccounts, CommerceChannels, CommerceInstallations, CommerceOverview, CommerceSettings } from "./workspace";

import { CommerceAttributeMappings, CommerceCategoryMappings } from "./taxonomy";

import { commerceDashboardContributions } from "./dashboard";
import { CommerceWorklistView } from "./worklists";

const viewComponents = {
  "commerce-stock-rules": { component: () => <CommerceWorklistView list="stock-rules" />, icon: Package },
  "commerce-stock-allocations": { component: () => <CommerceWorklistView list="stock-allocations" />, icon: Package },
  "commerce-stock-conflicts": { component: () => <CommerceWorklistView list="stock-conflicts" />, icon: Package },
  "commerce-sync-errors": { component: () => <CommerceWorklistView list="sync-errors" />, icon: ListFilter },
  "commerce-clarifications": { component: () => <CommerceWorklistView list="clarifications" />, icon: ClipboardList },
  "commerce-settings": { component: CommerceSettings, icon: Cable },
  "commerce-listings": { component: () => <CommerceCatalog initialView="listings" />, icon: Package },
  "commerce-category-mappings": { component: CommerceCategoryMappings, icon: FolderTree },
  "commerce-attribute-mappings": { component: CommerceAttributeMappings, icon: ListFilter },
  "commerce-order-lifecycle": { component: CommerceLifecycle, icon: ClipboardList },
  "commerce-order-imports": { component: CommerceOrderImports, icon: ClipboardList },
  "commerce-pricing": { component: CommercePricing, icon: Store },
  "commerce-catalog": { component: CommerceCatalog, icon: Package },
  "commerce-overview": { component: CommerceOverview, icon: LayoutDashboard },
  "commerce-channels": { component: CommerceChannels, icon: Store },
  "commerce-accounts": { component: CommerceAccounts, icon: ShoppingBag },
  "commerce-installations": { component: CommerceInstallations, icon: Cable },
};

export const commerceWeb: WebModule = {
  id: "commerce",
  optIn: true,
  homeWidgets: commerceDashboardContributions,
  minAccess: "editor",
  displayName: { en: "Commerce", de: "E-Commerce" },
  description: { en: "Connector installations, platform accounts and sales channels.", de: "Connector-Installationen, Plattformkonten und Verkaufskanäle." },
  views: commerceWorkspaceViews.map((view, index) => ({
    key: view.id, path: view.path, component: viewComponents[view.id].component,
    nav: { label: view.label, icon: viewComponents[view.id].icon, order: 10 * index,
      feature: "feature" in view ? view.feature : undefined },
  })),
};
