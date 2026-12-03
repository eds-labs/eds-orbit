import { Receipt, UsersRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { SalesView } from "./sales";
import { CustomerWorkspace } from "./customer-workspace";
export const salesWeb: WebModule = {
  id: "sales",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Sales", de: "Vertrieb" },
  description: { en: "Sales", de: "Vertrieb" },
  groupOrder: 42,
  views: [
    {
      key: "sales",
      path: "",
      component: SalesView,
      legacyPaths: ["/finance/sales"],
      nav: { label: { en: "Sales", de: "Vertrieb" }, icon: Receipt, order: 0 },
    },
    {
      key: "sales-customers",
      path: "customers",
      component: CustomerWorkspace,
      nav: {
        label: { en: "Customers", de: "Kunden" },
        icon: UsersRound,
        order: 1,
      },
    },
  ],
};
