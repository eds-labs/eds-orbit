import { ContactRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { CustomerAccessView } from "./access-view";
export const customer_portalWeb: WebModule = {
  id: "customer-portal",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Customer Portal", de: "Kundenportal" },
  description: { en: "Customer Portal", de: "Kundenportal" },
  groupOrder: 46,
  views: [
    {
      key: "customer-portal",
      path: "",
      component: CustomerAccessView,
      legacyPaths: ["/finance/customer-access"],
      nav: {
        label: { en: "Customer Portal", de: "Kundenportal" },
        icon: ContactRound,
        order: 0,
      },
    },
  ],
};
