import { Package } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { InventoryView } from "./inventory";
import { InventoryArticleView } from "./article-view";
export const inventoryWeb: WebModule = {
  id: "inventory",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Inventory", de: "Warenwirtschaft" },
  description: { en: "Inventory", de: "Warenwirtschaft" },
  groupOrder: 43,
  views: [
    {
      key: "inventory",
      path: "",
      component: InventoryView,
      legacyPaths: [],
      nav: {
        label: { en: "Inventory", de: "Warenwirtschaft" },
        icon: Package,
        order: 0,
      },
    },
    {
      key: "inventory-article",
      path: "articles",
      subpaths: true,
      component: InventoryArticleView,
      navKey: "inventory",
      title: { en: "Article details", de: "Artikeldetails" },
    },
  ],
};
