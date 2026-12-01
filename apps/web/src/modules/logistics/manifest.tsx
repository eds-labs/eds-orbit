import { Truck } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { ShippingView } from "./shipping";
export const logisticsWeb: WebModule = {
  id: "logistics",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Logistics", de: "Logistik" },
  description: { en: "Logistics", de: "Logistik" },
  groupOrder: 44,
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
  ],
};
