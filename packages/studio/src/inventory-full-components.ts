import {
  advancedArticleStudioView,
  articleStockOverviewId,
} from "./inventory.ts";
import type { StudioComplexComponent, StudioText } from "./layout.ts";

export const fullArticleStudioViewKey = "inventory.article.detail";

export const fullArticleStudioComponentIds = {
  stockOverview: articleStockOverviewId,
  overview: "inventory.article.overview",
  classification: "inventory.article.classification",
  categories: "inventory.article.categories",
  attributes: "inventory.article.attributes",
  identifiers: "inventory.article.identifiers",
  units: "inventory.article.units",
  content: "inventory.article.content",
  eligibility: "inventory.article.eligibility",
  stockPositions: "inventory.article.stock-positions",
  logistics: "inventory.article.logistics",
  stockBooking: "inventory.article.stock-booking",
  bundleAvailability: "inventory.article.bundle-availability",
  bundle: "inventory.article.bundle",
  bundleUsage: "inventory.article.bundle-usage",
  variants: "inventory.article.variants",
  relations: "inventory.article.relations",
  supplierSources: "inventory.article.supplier-sources",
  pricingOverview: "inventory.article.pricing-overview",
  pricingPurchase: "inventory.article.pricing-purchase",
  pricingSales: "inventory.article.pricing-sales",
  pricingConditions: "inventory.article.pricing-conditions",
  pricingCalculation: "inventory.article.pricing-calculation",
  pricingHistory: "inventory.article.pricing-history",
  safety: "inventory.article.safety",
  media: "inventory.article.media",
  documents: "inventory.article.documents",
  commerceChannels: "inventory.article.commerce-channels",
} as const;

export type FullArticleStudioComponent =
  keyof typeof fullArticleStudioComponentIds;

function text(de: string, en: string): StudioText {
  return { de, en };
}

type ComponentDefinition = Pick<
  StudioComplexComponent,
  "category" | "state" | "dataNeeds"
> &
  Partial<
    Pick<StudioComplexComponent, "minSpan" | "modes" | "permission" | "license">
  > & {
    label: StudioText;
    description: StudioText;
  };

function articleComponent(
  key: FullArticleStudioComponent,
  definition: ComponentDefinition,
): StudioComplexComponent {
  return {
    id: fullArticleStudioComponentIds[key],
    entities: ["article"],
    views: [fullArticleStudioViewKey],
    modes: ["view", "edit"],
    permission: "inventory.read",
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    preview: "synthetic",
    version: 1,
    ...definition,
  };
}

export const fullArticleStudioComponents: readonly StudioComplexComponent[] = [
  {
    ...advancedArticleStudioView.complexComponents[0],
    views: [
      ...advancedArticleStudioView.complexComponents[0].views,
      fullArticleStudioViewKey,
    ],
  },
  articleComponent("overview", {
    label: text("Artikelübersicht", "Article overview"),
    description: text(
      "Zeigt Kennungen und die vorhandene Artikelübersicht.",
      "Shows identifiers and the existing article summary.",
    ),
    category: "information",
    minSpan: 6,
    state: "none",
    dataNeeds: ["article"],
  }),
  articleComponent("commerceChannels", {
    label: text("Verkaufskanäle", "Sales channels"),
    description: text("Zeigt zugeordnete Kanäle, Listings, Preise und Bestände.", "Shows channel assignments, listings, prices and stock."),
    category: "module",
    state: "own",
    dataNeeds: ["commerce.articleChannels"],
    permission: "commerce.read",
    license: "module:commerce",
  }),
  articleComponent("classification", {
    label: text("Warengruppe und Artikel-Tags", "Item group and article tags"),
    description: text(
      "Verwendet die vorhandenen Auswahlen und den gemeinsamen Artikelentwurf.",
      "Uses the existing pickers and shared article draft.",
    ),
    category: "module",
    state: "shared",
    dataNeeds: [
      "article.classification",
      "inventory.itemGroups",
      "inventory.articleTags",
    ],
  }),
  articleComponent("categories", {
    label: text(
      "Kategorien und Hauptkategorie",
      "Categories and primary category",
    ),
    description: text(
      "Ordnet dem Artikel vorhandene Kategorien zu.",
      "Assigns existing categories to the article.",
    ),
    category: "module",
    state: "shared",
    dataNeeds: [
      "article.categoryIds",
      "article.primaryCategoryId",
      "inventory.categories",
    ],
  }),
  articleComponent("attributes", {
    label: text("Attribute und Merkmale", "Attributes and characteristics"),
    description: text(
      "Enthält dynamische Werte samt Kategorie- und Pflichtmerkmalregeln.",
      "Includes dynamic values with the existing category and required-attribute rules.",
    ),
    category: "module",
    state: "shared",
    dataNeeds: [
      "article.attributes",
      "article.categoryIds",
      "inventory.attributeDefinitions",
    ],
  }),
  articleComponent("identifiers", {
    label: text("Weitere Artikelkennungen", "Additional item identifiers"),
    description: text(
      "Bearbeitet mehrwertige Kennungen im gemeinsamen Artikelentwurf.",
      "Edits additional identifiers in the shared article draft.",
    ),
    category: "table",
    state: "shared",
    dataNeeds: ["article.identifiers", "article.units"],
  }),
  articleComponent("units", {
    label: text("Mengeneinheiten und Umrechnungen", "Units and conversions"),
    description: text(
      "Nutzt vorhandene Artikel- und Verpackungseinheiten mit Umrechnungen.",
      "Uses existing article and packaging units with their conversions.",
    ),
    category: "table",
    state: "shared",
    dataNeeds: ["article.units", "inventory.unitCatalog"],
  }),
  articleComponent("content", {
    label: text(
      "Beschreibungen, Belegtexte und SEO",
      "Descriptions, document text and SEO",
    ),
    description: text(
      "Verwendet den vorhandenen mehrsprachigen Editor für strukturierte Inhalte.",
      "Uses the existing localized editor for structured content.",
    ),
    category: "module",
    state: "shared",
    dataNeeds: [
      "article.content",
      "article.variantGroupContent",
      "inventory.contentLanguages",
    ],
  }),
  articleComponent("eligibility", {
    label: text("Fachliche Verfügbarkeit", "Business eligibility"),
    description: text(
      "Zeigt die vorhandenen Gründe für Einschränkungen bei Verkauf, Einkauf und Bestand.",
      "Shows the existing reasons for sales, purchasing and stock restrictions.",
    ),
    category: "status",
    minSpan: 6,
    state: "none",
    dataNeeds: ["article.master.eligibility"],
  }),
  articleComponent("stockPositions", {
    label: text("Lagerpositionen", "Stock positions"),
    description: text(
      "Zeigt den Bestand je Lagerplatz und öffnet Disposition, Reichweite, Inventur und berechtigte Lagerbuchungen.",
      "Shows stock by location and opens replenishment, stock coverage, stock counts and authorized stock operations.",
    ),
    category: "table",
    state: "own",
    dataNeeds: ["article.positions", "inventory.locations"],
  }),
  articleComponent("logistics", {
    label: text("Artikel-Logistik", "Article logistics"),
    description: text(
      "Zeigt Maße, Gewichte, die Versandklasse und bevorzugte Verpackungen je Artikeleinheit.",
      "Shows dimensions, weights, shipping class and preferred packaging by article unit.",
    ),
    category: "information",
    state: "own",
    dataNeeds: ["article"],
  }),
  articleComponent("stockBooking", {
    label: text("Bestandsbuchung", "Stock booking"),
    description: text(
      "Öffnet den vorhandenen Buchungsweg mit eigener Bestätigung und Auftragsidentität.",
      "Uses the existing booking workflow with its own confirmation and request identity.",
    ),
    category: "action",
    modes: ["edit"],
    permission: "inventory.write",
    state: "own",
    dataNeeds: ["article.positions", "article.master.eligibility"],
  }),
  articleComponent("bundleAvailability", {
    label: text("Setverfügbarkeit", "Bundle availability"),
    description: text(
      "Zeigt die verfügbare Menge eines vorhandenen Handelssets.",
      "Shows availability for an existing bundle.",
    ),
    category: "information",
    minSpan: 6,
    state: "none",
    dataNeeds: ["article.bundleAvailability", "article.bundle"],
  }),
  articleComponent("bundle", {
    label: text("Handelsset und Stückliste", "Bundle and bill of materials"),
    description: text(
      "Verwendet den vorhandenen versionierten Stücklisteneditor mit separatem Speichern.",
      "Uses the existing versioned bill of materials editor with its own save flow.",
    ),
    category: "module",
    state: "own",
    dataNeeds: [
      "article.bundle",
      "article.bundleHistory",
      "inventory.unitCatalog",
    ],
  }),
  articleComponent("bundleUsage", {
    label: text("Verwendung in Stücklisten", "Bill-of-materials usage"),
    description: text(
      "Listet die vorhandenen Stücklisten, die diesen Artikel verwenden.",
      "Lists existing bills of materials using this item.",
    ),
    category: "table",
    state: "none",
    dataNeeds: ["article.bundleUsage"],
  }),
  articleComponent("variants", {
    label: text("Varianten und Variantengruppe", "Variants and variant group"),
    description: text(
      "Öffnet die vorhandene Variantenansicht und deren Fachaktionen.",
      "Displays the existing variant panel and its domain actions.",
    ),
    category: "module",
    state: "own",
    dataNeeds: ["article.variantGroup", "inventory.variantGroups"],
  }),
  articleComponent("relations", {
    label: text("Artikelbeziehungen", "Article relationships"),
    description: text(
      "Verwendet bestehende Beziehungs-, Kompatibilitäts- und Vererbungsregeln.",
      "Uses existing relationship, compatibility and inheritance rules.",
    ),
    category: "table",
    state: "own",
    dataNeeds: ["article.relationships"],
  }),
  articleComponent("supplierSources", {
    label: text("Lieferantenbezugsquellen", "Supplier sources"),
    description: text(
      "Zeigt berechtigte Bezugsquellen, Preisvergleiche und Kalkulations-EK aus dem Einkauf.",
      "Shows authorized supplier sources, price comparisons and purchase cost bases.",
    ),
    category: "module",
    state: "own",
    permission: "purchasing.read",
    license: "module:purchasing",
    dataNeeds: ["purchasing.articleSources", "purchasing.priceComparison", "purchasing.costBasis"],
  }),
  articleComponent("pricingOverview", {
    label: text("Preisübersicht", "Price overview"),
    description: text(
      "Zeigt die für den Artikel berechtigten Verkaufs- und Einkaufsdaten.",
      "Displays the authorized Sales and Purchasing data for the article.",
    ),
    category: "information",
    state: "none",
    dataNeeds: ["sales.articlePriceQuote", "purchasing.costBasis"],
  }),
  articleComponent("pricingPurchase", {
    label: text("Einkaufspreise", "Purchase prices"),
    description: text("Nutzt den vorhandenen Einkaufspreisvergleich.", "Uses the native purchase-price comparison."),
    category: "module",
    state: "own",
    permission: "purchasing.read",
    license: "module:purchasing",
    dataNeeds: ["purchasing.articleSources", "purchasing.priceComparison", "purchasing.costBasis"],
  }),
  articleComponent("pricingSales", {
    label: text("Verkaufspreise & Staffeln", "Sales prices & tiers"),
    description: text("Nutzt Preisvorschau und versionierte Verkaufsregeln.", "Uses native quotes and versioned Sales rules."),
    category: "module",
    state: "own",
    permission: "sales.pricing.read",
    license: "module:sales",
    dataNeeds: ["sales.articlePriceLists", "sales.articlePriceHistory"],
  }),
  articleComponent("pricingConditions", {
    label: text("Kundenkonditionen", "Customer conditions"),
    description: text("Nutzt den nativen Kundenpreis und berechtigte Konditionsrevisionen.", "Uses native customer quotes and authorized condition revisions."),
    category: "module",
    state: "own",
    permission: "sales.conditions.read",
    license: "module:sales",
    dataNeeds: ["sales.articlePriceQuote", "sales.articleConditionHistory"],
  }),
  articleComponent("pricingCalculation", {
    label: text("Kalkulation", "Calculation"),
    description: text("Verwendet die native Kalkulation mit freigegebener Einkaufskostenbasis.", "Uses native calculation with the authorized purchase cost basis."),
    category: "module",
    state: "own",
    permission: "sales.calculation.read",
    license: "module:sales",
    dataNeeds: ["sales.articleCalculation", "purchasing.costBasis"],
  }),
  articleComponent("pricingHistory", {
    label: text("Preishistorie", "Price history"),
    description: text("Zeigt nur die im Fachmodul erlaubten Preisrevisionen.", "Displays price revisions authorized by their owning module."),
    category: "table",
    state: "none",
    dataNeeds: ["sales.articlePriceHistory", "purchasing.articlePriceHistory"],
  }),
  articleComponent("safety", {
    label: text(
      "Produktsicherheit und Länderregeln",
      "Product safety and country rules",
    ),
    description: text(
      "Verwendet die vorhandenen Sicherheits-, Rückruf- und Transportbereiche.",
      "Uses the existing product-safety, recall and transport panels.",
    ),
    category: "module",
    state: "own",
    dataNeeds: [
      "article.safety",
      "article.countryRestrictions",
      "article.transport",
    ],
  }),
  articleComponent("media", {
    label: text("Artikelbilder und Medien", "Article images and media"),
    description: text(
      "Öffnet die vorhandene Galerie mit ihren berechtigten Dateiaktionen.",
      "Uses the existing gallery and its authorized file actions.",
    ),
    category: "media",
    state: "own",
    dataNeeds: ["article.media", "inventory.contentLanguages"],
  }),
  articleComponent("documents", {
    label: text("Dokumente und Datenblätter", "Documents and datasheets"),
    description: text(
      "Verwendet vorhandene Dateiversionen und den Datenblatt-Workflow.",
      "Uses existing file versions and the datasheet workflow.",
    ),
    category: "media",
    state: "own",
    dataNeeds: ["article.documents", "article.datasheets"],
  }),
];
