import { PurchasingDashboardWidget } from "./dashboard-widget";
import { studioWidgetContribution } from "@/platform/dashboard/widget-registration";
import { ShoppingBasket } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { SupplierWorkspace } from "./supplier-workspace";
import { PurchasingDirectFulfillment } from "./direct-fulfillment";
import { PurchasingPriceWorkspace } from "./purchasing-price-workspace";
import { PurchaseOrderWorkspace } from "./purchase-order-workspace";

export const purchasingWeb: WebModule = {
  id: "purchasing",
  optIn: true,
  displayName: { en: "Purchasing", de: "Einkauf" },
  description: {
    en: "Supplier profiles, sources and purchase orders.",
    de: "Lieferantenprofile, Bezugsquellen und Bestellungen.",
  },
  homeWidgets: [studioWidgetContribution("purchasing.open-orders", PurchasingDashboardWidget)],
  views: [
    {
      key: "purchasing-suppliers",
      path: "",
      component: SupplierWorkspace,
      nav: {
        label: { en: "Suppliers", de: "Lieferanten" },
        icon: ShoppingBasket,
        order: 0,
        workspace: { id: "customers-suppliers", order: 20 },
      },
    },
    {
      key: "purchasing-orders",
      path: "orders",
      component: PurchaseOrderWorkspace,
      navKey: "purchasing-suppliers",
      title: { en: "Purchase orders", de: "Bestellungen" },
    },
    {
      key: "purchasing-price-lists",
      path: "price-lists",
      component: PurchasingPriceWorkspace,
      navKey: "purchasing-suppliers",
      title: { en: "Purchase price lists", de: "Einkaufspreislisten" },
    },
    {
      key: "purchasing-direct-fulfillment",
      path: "direct-fulfillment",
      component: PurchasingDirectFulfillment,
      navKey: "purchasing-suppliers",
      title: { en: "Dropshipping orders", de: "Dropshipping-Bestellungen" },
    },
  ],
};
