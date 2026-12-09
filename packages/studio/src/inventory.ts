import {
  studioSpans,
  type StudioField,
  type StudioMode,
  type StudioText,
  type StudioView,
} from "./layout.ts";

function text(de: string, en: string): StudioText {
  return { de, en };
}

const identity = text("Identität", "Identity");
const maker = text("Hersteller und Marke", "Manufacturer and brand");
const modes: readonly StudioMode[] = ["view", "edit"];
const readOnlyStockIdentity = text(
  "Schreibgeschützt, da mit vorhandenen Lagerpositionen verknüpft.",
  "Read-only because it is linked to existing stock positions.",
);

type ArticleFieldDefinition = Pick<
  StudioField,
  "label" | "category" | "sample"
> &
  Partial<
    Pick<
      StudioField,
      | "control"
      | "dataType"
      | "binding"
      | "helpText"
      | "requiredIn"
      | "readOnlyIn"
    >
  > & { key: string };

function articleField<const Key extends string>({
  key,
  label,
  category,
  sample,
  control = "text",
  dataType = "string",
  binding = key,
  helpText,
  requiredIn = [],
  readOnlyIn = ["view"],
}: ArticleFieldDefinition & { key: Key }) {
  return {
    id: `erp.article.${key}` as const,
    module: "inventory",
    entity: "article",
    label,
    category,
    sample,
    control,
    dataType,
    binding,
    helpText,
    requiredIn,
    readOnlyIn,
    modes,
    readPermission: "inventory.read",
    writePermission: readOnlyIn.includes("edit") ? null : "inventory.write",
    introducedIn: 1,
    status: "active",
    defaultSpan: 6,
    allowedSpans: studioSpans,
  } as const satisfies StudioField;
}

export const articleStudioFields = [
  articleField({
    key: "sku",
    label: text("Artikelnummer / SKU", "Item number / SKU"),
    category: identity,
    sample: "ORB-1042",
    readOnlyIn: modes,
    helpText: readOnlyStockIdentity,
  }),
  articleField({
    key: "baseUnit",
    label: text("Basiseinheit", "Base unit"),
    category: identity,
    sample: "pc",
    binding: "baseUnitCode",
    readOnlyIn: modes,
    helpText: readOnlyStockIdentity,
  }),
  articleField({
    key: "name",
    label: text("Bezeichnung", "Name"),
    category: identity,
    sample: "Orbit sample item",
    requiredIn: ["edit"],
  }),
  articleField({
    key: "gtin",
    label: text("EAN / GTIN", "EAN / GTIN"),
    category: identity,
    sample: "4006381333931",
    binding: "ean",
    helpText: text(
      "Optional, 8, 12, 13 oder 14 Ziffern mit gültiger Prüfziffer.",
      "Optional, 8, 12, 13 or 14 digits with a valid check digit.",
    ),
  }),
  articleField({
    key: "manufacturer",
    label: text("Hersteller", "Manufacturer"),
    category: maker,
    sample: "Sample Manufacturing",
    control: "reference",
    dataType: "reference",
    binding: "manufacturerId",
  }),
  articleField({
    key: "brand",
    label: text("Marke", "Brand"),
    category: maker,
    sample: "Orbit Example",
    control: "reference",
    dataType: "reference",
    binding: "brandId",
  }),
  articleField({
    key: "manufacturerPartNumber",
    label: text(
      "Herstellerartikelnummer (HAN/MPN)",
      "Manufacturer part number (MPN)",
    ),
    category: maker,
    sample: "X1042",
  }),
  articleField({
    key: "condition",
    label: text("Artikelzustand", "Item condition"),
    category: identity,
    sample: "New",
    control: "select",
    dataType: "enum",
    binding: "master.condition",
  }),
] as const;

export type ArticleStudioFieldId = (typeof articleStudioFields)[number]["id"];

export const articleStudioView = {
  key: "inventory.article.general",
  module: "inventory",
  entity: "article",
  label: text("Artikel – Stammdaten", "Article – Master data"),
  fields: articleStudioFields,
  standardLayout: {
    schemaVersion: 1,
    nodes: articleStudioFields.map((field) => ({
      id: field.id.split(".").at(-1)!,
      kind: "field",
      fieldId: field.id,
      span: field.defaultSpan,
    })),
  },
} as const satisfies StudioView;

export const articleStockOverviewId = "inventory.article.stock-overview";
export const articleTypeSourceId = "inventory.article.type";

export const advancedArticleStudioView = {
  ...articleStudioView,
  modes,
  layoutTypes: ["form", "tabs", "tree", "hybrid"],
  conditionSources: [{
    id: articleTypeSourceId,
    label: text("Artikeltyp", "Item type"),
    type: "enum",
    values: ["stock", "packaging", "service", "bundle"],
  }],
  previewContexts: [
    { id: "stock", label: text("Lagerartikel", "Stock item"), values: { [articleTypeSourceId]: "stock" } },
    { id: "service", label: text("Dienstleistung", "Service"), values: { [articleTypeSourceId]: "service" } },
    { id: "bundle", label: text("Set", "Bundle"), values: { [articleTypeSourceId]: "bundle" } },
  ],
  complexComponents: [{
    id: articleStockOverviewId,
    label: text("Bestandsübersicht", "Stock overview"),
    category: "information",
    description: text(
      "Zeigt die vorhandene Bestandsübersicht ohne Buchungsaktion.",
      "Displays the existing stock overview.",
    ),
    entities: ["article"],
    views: [articleStudioView.key],
    modes,
    permission: "inventory.read",
    minSpan: 6,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["article.positions"],
    state: "none",
    preview: "synthetic",
    version: 1,
  }],
} as const satisfies StudioView;
