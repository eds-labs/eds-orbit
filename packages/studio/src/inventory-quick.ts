import { fullArticleStudioView } from "./inventory-full.ts";
import {
  fullArticleStudioComponentIds as componentIds,
  type FullArticleStudioComponent,
} from "./inventory-full-components.ts";
import type {
  StudioComplexComponent,
  StudioContainerNode,
  StudioLayout,
  StudioNode,
  StudioView,
} from "./layout.ts";

export const quickArticleStudioViewKey = "inventory.article.quick";

const componentModes = {
  stockOverview: "read-only",
  overview: "read-only",
  classification: "shared-draft",
  categories: "shared-draft",
  attributes: "shared-draft",
  identifiers: "shared-draft",
  units: "shared-draft",
  content: "full-detail-only",
  eligibility: "read-only",
  stockPositions: "read-only",
  logistics: "read-only",
  stockBooking: "protected-action",
  bundleAvailability: "read-only",
  bundle: "full-detail-only",
  bundleUsage: "read-only",
  variants: "read-only",
  relations: "full-detail-only",
  supplierSources: "native-action",
  pricingOverview: "native-action",
  pricingPurchase: "full-detail-only",
  pricingSales: "full-detail-only",
  pricingConditions: "full-detail-only",
  pricingCalculation: "full-detail-only",
  pricingHistory: "full-detail-only",
  safety: "full-detail-only",
  media: "read-only",
  documents: "read-only",
  commerceChannels: "native-action",
} as const satisfies Record<
  FullArticleStudioComponent,
  "shared-draft" | "read-only" | "native-action" | "full-detail-only" | "protected-action"
>;

export const quickArticleComponentCoverage = (
  Object.keys(componentModes) as FullArticleStudioComponent[]
).map((key) => ({ id: componentIds[key], mode: componentModes[key] }));

const quickComponents: readonly StudioComplexComponent[] =
  fullArticleStudioView.complexComponents.flatMap((component) => {
    const mode = quickArticleComponentCoverage.find(
      ({ id }) => id === component.id,
    )?.mode;
    if (mode !== "shared-draft" && mode !== "read-only" && mode !== "native-action") return [];
    const presentation =
      mode === "native-action" ? { state: "own" as const } : mode === "read-only" && component.state !== "none"
        ? {
            state: "none" as const,
            description: {
              de: "Die Schnellbearbeitung zeigt die vorhandenen Daten schreibgeschützt an.",
              en: "Quick edit shows the existing data in read-only mode.",
            },
          }
        : {};
    return [
      {
        ...component,
        ...presentation,
        ...(component.id === componentIds.pricingOverview && {
          label: { de: "Standard-Verkaufspreis", en: "Standard sales price" },
          permission: "sales.pricing.read",
          license: "module:sales",
          dataNeeds: ["sales.articlePriceQuote", "sales.articlePriceLists", "sales.articlePriceHistory"],
          description: {
            de: "Zeigt den aktuellen VK und erlaubt die versionierte Pflege einfacher Standardpreise.",
            en: "Shows the current price and supports versioned edits for simple standard prices.",
          },
        }),
        ...(component.id === componentIds.supplierSources && {
          dataNeeds: ["purchasing.articleSources", "purchasing.costBasis", "purchasing.sourcePrices"],
          description: {
            de: "Ordnet Lieferanten zu und veröffentlicht berechtigte EK-Preisrevisionen.",
            en: "Links suppliers and publishes authorized purchase price revisions.",
          },
        }),
        views: [quickArticleStudioViewKey],
      },
    ];
  });

function field(key: string): StudioNode {
  const fieldId = `erp.article.${key}`;
  const definition = fullArticleStudioView.fields.find(
    ({ id }) => id === fieldId,
  );
  if (!definition) throw new Error(`Unknown quick-edit field ${fieldId}`);
  return {
    id: `field-${key}`,
    kind: "field",
    fieldId,
    span: definition.defaultSpan,
  };
}

function component(key: FullArticleStudioComponent): StudioNode {
  const componentId = componentIds[key];
  const definition = quickComponents.find(({ id }) => id === componentId);
  if (!definition)
    throw new Error(`Unknown quick-edit component ${componentId}`);
  return {
    id: `panel-${key}`,
    kind: "registered",
    componentId,
    span: definition.defaultSpan,
  };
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

export function quickArticleStandardLayout(locale: "de" | "en"): StudioLayout {
  const label = (de: string, en: string) => (locale === "de" ? de : en);
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-article-tabs",
        kind: "tabs",
        span: 12,
        children: [
          {
            ...tab("master", label("Stammdaten", "Master data"), [
              {
                id: "master-identity",
                kind: "group",
                title: label("Identifikation", "Identification"),
                span: 12,
                children: [
                  field("sku"),
                  field("name"),
                  field("articleType"),
                  field("gtin"),
                  field("manufacturer"),
                  field("brand"),
                  field("manufacturerPartNumber"),
                  field("baseUnit"),
                  field("condition"),
                ],
              },
              {
                id: "master-customs",
                kind: "group",
                title: label("Herkunft und Zoll", "Origin and customs"),
                span: 12,
                children: [
                  field("originCountry"),
                  field("customsCode"),
                  field("customsSystem"),
                ],
              },
            ]),
            isDefault: true,
          },
          tab("commerce", label("Kaufmännische Daten", "Commercial data"), [
            field("taxClassId"),
            component("eligibility"),
          ]),
          tab("prices", label("Preise", "Prices"), [
            component("pricingOverview"),
            component("supplierSources"),
          ]),
          tab("stock", label("Lager", "Stock"), [
            component("stockOverview"),
            component("stockPositions"),
            component("logistics"),
          ]),
          tab("sales-channels", label("Verkaufskanäle", "Sales channels"), [
            component("commerceChannels"),
          ]),
          tab("variants", label("Varianten", "Variants"), [
            component("variants"),
          ]),
          tab("media", label("Medien", "Media"), [
            component("media"),
            component("documents"),
          ]),
        ],
      },
    ],
  };
}

export const quickArticleStudioView = {
  ...fullArticleStudioView,
  key: quickArticleStudioViewKey,
  label: { de: "Artikel – Schnellbearbeitung", en: "Article – Quick edit" },
  layoutTypes: ["tabs", "form"],
  complexComponents: quickComponents,
  standardLayout: quickArticleStandardLayout("en"),
} satisfies StudioView;
