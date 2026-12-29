import { advancedArticleStudioView } from "./inventory.ts";
import {
  fullArticleStudioComponentIds as componentIds,
  fullArticleStudioComponents,
  fullArticleStudioViewKey,
} from "./inventory-full-components.ts";
import { fullArticleStudioFields } from "./inventory-full-fields.ts";
import type {
  StudioContainerNode,
  StudioIcon,
  StudioField,
  StudioLayout,
  StudioNode,
  StudioView,
} from "./layout.ts";

export { fullArticleStudioViewKey };

const fieldsById = new Map<string, StudioField>(
  fullArticleStudioFields.map((field) => [field.id, field]),
);
const componentsById = new Map(
  fullArticleStudioComponents.map((component) => [component.id, component]),
);

function field(key: string): StudioNode {
  const fieldId = `erp.article.${key}`;
  const definition = fieldsById.get(fieldId);
  if (!definition) throw new Error(`Unknown article layout field ${fieldId}`);
  return {
    id: `field-${key}`,
    kind: "field",
    fieldId,
    span: definition.defaultSpan,
  };
}

function component(key: keyof typeof componentIds): StudioNode {
  const componentId = componentIds[key];
  const definition = componentsById.get(componentId);
  if (!definition)
    throw new Error(`Unknown article layout component ${componentId}`);
  return {
    id: `panel-${key}`,
    kind: "registered",
    componentId,
    span: definition.defaultSpan,
  };
}

function entry(
  id: string,
  title: string,
  icon: StudioIcon,
  children: StudioNode[],
): StudioContainerNode {
  return { id, kind: "navItem", title, icon, span: 12, children };
}

function group(
  id: string,
  title: string,
  children: StudioNode[],
): StudioContainerNode {
  return { id, kind: "navGroup", title, span: 12, children };
}

function tab(
  id: string,
  title: string,
  children: StudioNode[],
): StudioContainerNode {
  return {
    id,
    kind: "tab",
    title,
    span: 12,
    children: [{ id: `${id}-content`, kind: "tabContent", span: 12, children }],
  };
}

export function articlePricingGroup(locale: "de" | "en"): StudioContainerNode {
  const label = (de: string, en: string) => (locale === "de" ? de : en);
  return group(
    "pricing-group",
    label("Preise & Kalkulation", "Prices & calculation"),
    [
      entry(
        "article-price-summary",
        label("Preisübersicht", "Price overview"),
        "sales",
        [component("pricingOverview")],
      ),
      entry(
        "pricing-sales",
        label("Verkaufspreise & Staffeln", "Sales prices & tiers"),
        "sales",
        [component("pricingSales")],
      ),
      entry(
        "pricing-purchase",
        label("Einkaufspreise", "Purchase prices"),
        "sales",
        [component("pricingPurchase")],
      ),
      entry(
        "pricing-conditions",
        label("Kundenkonditionen", "Customer conditions"),
        "sales",
        [component("pricingConditions")],
      ),
      entry(
        "pricing-calculation",
        label("Kalkulation", "Calculation"),
        "sales",
        [component("pricingCalculation")],
      ),
      entry(
        "pricing-history",
        label("Preishistorie", "Price history"),
        "sales",
        [component("pricingHistory")],
      ),
    ],
  );
}

export function insertArticlePricingGroup(
  children: StudioNode[],
  pricing: StudioContainerNode,
): StudioNode[] {
  const masterIndex = children.findIndex(
    (node) => node.kind === "navItem" && node.id === "master",
  );
  const insertionIndex = masterIndex < 0 ? children.length : masterIndex + 1;
  return [
    ...children.slice(0, insertionIndex),
    pricing,
    ...children.slice(insertionIndex),
  ];
}

/** Delivered layout revision 5. Stable node IDs are also used by native deep links. */
export function fullArticleStandardLayout(locale: "de" | "en"): StudioLayout {
  const label = (de: string, en: string) => (locale === "de" ? de : en);
  const masterTabs: StudioContainerNode = {
    id: "master-tabs",
    kind: "tabs",
    span: 12,
    children: [
      tab("general", label("Allgemein", "General"), [
        field("name"),
        field("sku"),
        field("baseUnit"),
        field("articleType"),
        field("condition"),
        field("releaseDate"),
        field("discontinueDate"),
        field("successorArticleId"),
        field("internalNote"),
      ]),
      tab("identity", label("Identifikation", "Identification"), [
        field("gtin"),
        component("identifiers"),
      ]),
      tab("maker", label("Hersteller und Marke", "Manufacturer and brand"), [
        field("manufacturer"),
        field("brand"),
        field("manufacturerPartNumber"),
      ]),
      tab("commercial", label("Kaufmännische Daten", "Commercial data"), [
        field("salesEnabled"),
        field("purchasingEnabled"),
        field("stockMode"),
        field("taxClassId"),
        component("eligibility"),
      ]),
      tab("origin", label("Herkunft und Zoll", "Origin and customs"), [
        field("originCountry"),
        field("customsCode"),
        field("customsSystem"),
      ]),
      tab("units", label("Mengeneinheiten", "Quantity units"), [
        component("units"),
      ]),
    ],
  };
  return {
    schemaVersion: 2,
    layoutType: "hybrid",
    nodes: [
      {
        id: "article-navigation",
        kind: "navigation",
        span: 12,
        children: [
          entry("overview", label("Übersicht", "Overview"), "overview", [
            component("overview"),
          ]),
          {
            ...entry("master", label("Stammdaten", "Master data"), "details", [
              masterTabs,
            ]),
            isDefault: true,
          },
          articlePricingGroup(locale),
          entry(
            "content",
            label("Beschreibungen und SEO", "Descriptions and SEO"),
            "documents",
            [component("content")],
          ),
          group(
            "classification-group",
            label("Klassifizierung", "Classification"),
            [
              entry(
                "classification",
                label("Warengruppe und Tags", "Item group and tags"),
                "details",
                [component("classification")],
              ),
              entry(
                "categories",
                label("Kategorien", "Categories"),
                "details",
                [component("categories")],
              ),
              entry("attributes", label("Merkmale", "Attributes"), "details", [
                component("attributes"),
              ]),
            ],
          ),
          group(
            "stock-group",
            label("Lager und Logistik", "Stock and logistics"),
            [
              entry(
                "positions",
                label("Lagerpositionen", "Stock positions"),
                "stock",
                [
                  component("stockOverview"),
                  component("stockPositions"),
                  component("logistics"),
                  component("bundleAvailability"),
                ],
              ),
              entry(
                "booking",
                label("Bestandsbuchung", "Stock booking"),
                "stock",
                [component("stockBooking")],
              ),
            ],
          ),
          entry(
            "sources",
            label("Lieferanten und Beschaffung", "Suppliers and purchasing"),
            "sales",
            [component("supplierSources")],
          ),
          entry("variants", label("Varianten", "Variants"), "details", [
            component("variants"),
          ]),
          entry(
            "bom",
            label(
              "Handelssets und Stücklisten",
              "Trade sets and bills of materials",
            ),
            "details",
            [component("bundle"), component("bundleUsage")],
          ),
          entry(
            "relations",
            label("Artikelbeziehungen", "Article relationships"),
            "details",
            [component("relations")],
          ),
          group(
            "media-group",
            label("Medien und Dokumente", "Media and documents"),
            [
              entry(
                "media",
                label("Bilder und Medien", "Images and media"),
                "media",
                [component("media")],
              ),
              entry(
                "documents",
                label("Dokumente und Datenblätter", "Documents and datasheets"),
                "documents",
                [component("documents")],
              ),
            ],
          ),
          entry("sales-channels", label("Verkaufskanäle", "Sales channels"), "details", [
            component("commerceChannels"),
          ]),
          entry(
            "safety",
            label("Produktsicherheit", "Product safety"),
            "details",
            [component("safety")],
          ),
        ],
      },
    ],
  };
}

export const fullArticleStudioView = {
  ...advancedArticleStudioView,
  key: fullArticleStudioViewKey,
  label: { de: "Artikel – Vollansicht", en: "Article – Full record" },
  fields: fullArticleStudioFields,
  conditionallyRequiredFields: { edit: ["erp.article.customsCode"] },
  complexComponents: fullArticleStudioComponents,
  standardLayout: fullArticleStandardLayout("en"),
} satisfies StudioView;
