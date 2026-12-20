import { InventoryDashboardWidget, InventoryOperationsWidget } from "./dashboard-widget";
import { studioWidgetContribution } from "@/platform/dashboard/widget-registration";
import { Factory, GitFork, Layers3, Package, SlidersHorizontal, Tag, Tags, Warehouse } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { WarehouseWorkspace } from "./warehouse-workspace";
import { InventoryView } from "./inventory";
import { AttributeWorkspace } from "./attribute-workspace";
import { UnitCatalogWorkspace } from "./unit-catalog-dialog";
import { InventoryArticleView } from "./article-view";
import { VariantWorkspace } from "./variant-workspace";
import {
  ArticleTagWorkspace,
  ItemGroupWorkspace,
} from "./classification-workspace";
import {
  BrandWorkspace,
  ManufacturerWorkspace,
} from "./manufacturer-workspace";
import { TaxRatesWorkspace } from "./tax-rates-workspace";

export const inventoryWeb: WebModule = {
  id: "inventory",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Inventory", de: "Warenwirtschaft" },
  description: { en: "Inventory", de: "Warenwirtschaft" },
  groupOrder: 43,
  homeWidgets: [
    studioWidgetContribution("inventory.stock-access", InventoryDashboardWidget),
    studioWidgetContribution("inventory.stock-operations", InventoryOperationsWidget),
  ],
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
      key: "inventory-warehouses",
      path: "warehouses",
      component: WarehouseWorkspace,
      nav: {
        label: { en: "Warehouses and locations", de: "Lager und Lagerplätze" },
        icon: Warehouse,
        order: 7,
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
      key: "inventory-variant-groups",
      path: "variant-groups",
      subpaths: true,
      component: VariantWorkspace,
      nav: {
        label: { en: "Variant groups", de: "Variantengruppen" },
        icon: GitFork,
        order: 6,
      },
    },
    {
      key: "inventory-units",
      path: "units",
      component: UnitCatalogWorkspace,
      navKey: "inventory",
      title: { en: "Units of measure", de: "Mengeneinheiten" },
    },
    {
      key: "inventory-tax-rates",
      path: "tax-rates",
      component: TaxRatesWorkspace,
      navKey: "inventory",
      title: { en: "Tax rates", de: "Steuersätze" },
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
