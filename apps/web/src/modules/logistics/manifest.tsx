import { studioWidgetContribution } from "@/platform/dashboard/widget-registration";
import { LogisticsOperationsWidget } from "./dashboard-widget";
import { Truck } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { ShippingView } from "./shipping";
import { SupplierDispatchView } from "./direct-fulfillment";
import { LogisticsPartnerHistoryDetailView } from "./partner-history-detail";
export const logisticsWeb: WebModule = {
  id: "logistics",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Logistics", de: "Logistik" },
  description: { en: "Logistics", de: "Logistik" },
  groupOrder: 44,
  homeWidgets: [
    studioWidgetContribution("logistics.shipment-operations", LogisticsOperationsWidget),
  ],
  views: [
    {
      key: "logistics",
      path: "",
      component: ShippingView,
      legacyPaths: ["/finance/shipping"],
      nav: {
        label: { en: "Logistics", de: "Logistik" },
        icon: Truck,
        order: 0,
      },
    },
    {
      key: "logistics-direct-fulfillment",
      path: "direct-fulfillment",
      component: SupplierDispatchView,
      navKey: "logistics",
      title: { en: "Supplier dispatch", de: "Lieferantenversand" },
    },
    {
      key: "logistics-record",
      path: "record",
      component: LogisticsPartnerHistoryDetailView,
      navKey: "logistics",
      title: { en: "Logistics details", de: "Logistikdetails" },
    },
  ],
};
