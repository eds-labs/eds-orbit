import { ShoppingBasket } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { SupplierWorkspace } from "./supplier-workspace";

export const purchasingWeb: WebModule = {
  id: "purchasing",
  optIn: true,
  displayName: { en: "Purchasing", de: "Einkauf" },
  description: {
    en: "Supplier profiles and supplier groups.",
    de: "Lieferantenprofile und Lieferantengruppen.",
  },
  views: [
    {
      key: "purchasing-suppliers",
      path: "",
      component: SupplierWorkspace,
      nav: {
        label: { en: "Suppliers", de: "Lieferanten" },
        icon: ShoppingBasket,
        order: 0,
      },
    },
  ],
};
