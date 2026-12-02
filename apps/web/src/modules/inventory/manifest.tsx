import { Factory, Package, Tags } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { InventoryView } from "./inventory";
import { InventoryArticleView } from "./article-view";
import {
  BrandWorkspace,
  ManufacturerWorkspace,
} from "./manufacturer-workspace";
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
      key: "inventory-manufacturers",
      path: "manufacturers",
      subpaths: true,
      component: ManufacturerWorkspace,
      nav: {
        label: { en: "Manufacturers", de: "Hersteller" },
        icon: Factory,
        order: 1,
      },
    },
    {
      key: "inventory-brands",
      path: "brands",
      subpaths: true,
      component: BrandWorkspace,
      nav: {
        label: { en: "Brands", de: "Marken" },
        icon: Tags,
        order: 2,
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
