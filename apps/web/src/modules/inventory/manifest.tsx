import { Factory, Layers3, Package, SlidersHorizontal, Tag, Tags } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { InventoryView } from "./inventory";
import { AttributeWorkspace } from "./attribute-workspace";
import { InventoryArticleView } from "./article-view";
import {
  ArticleTagWorkspace,
  ItemGroupWorkspace,
} from "./classification-workspace";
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
      key: "inventory-item-groups",
      path: "item-groups",
      component: ItemGroupWorkspace,
      nav: {
        label: { en: "Item groups", de: "Warengruppen" },
        icon: Layers3,
        order: 3,
      },
    },
    {
      key: "inventory-article-tags",
      path: "article-tags",
      component: ArticleTagWorkspace,
      nav: {
        label: { en: "Article tags", de: "Artikel-Tags" },
        icon: Tag,
        order: 4,
      },
    },
    {
      key: "inventory-attributes",
      path: "attributes",
      component: AttributeWorkspace,
      nav: {
        label: { en: "Article attributes", de: "Artikelmerkmale" },
        icon: SlidersHorizontal,
        order: 5,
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
