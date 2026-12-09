import { articleStudioFields } from "./inventory.ts";
import { studioSpans, type StudioField } from "./layout.ts";

const identity = { de: "Artikeltyp und Termine", en: "Item type and dates" };
const release = {
  de: "Freigaben und Bestandsführung",
  en: "Permissions and inventory tracking",
};
const commercial = {
  de: "Kaufmännische Angaben",
  en: "Commercial information",
};
const internal = { de: "Interne Angaben", en: "Internal information" };

const additionalMaster = {
  articleType: {
    label: { de: "Artikeltyp", en: "Item type" },
    category: identity,
    control: "select",
    dataType: "enum",
    sample: "Stock item",
  },
  releaseDate: {
    label: { de: "Erscheinungsdatum", en: "Release date" },
    category: identity,
    control: "text",
    dataType: "string",
    sample: "2026-01-15",
  },
  discontinueDate: {
    label: { de: "Auslaufdatum", en: "Discontinuation date" },
    category: identity,
    control: "text",
    dataType: "string",
    sample: "2026-12-31",
  },
  successorArticleId: {
    label: { de: "Nachfolgeartikel", en: "Successor item" },
    category: identity,
    control: "reference",
    dataType: "reference",
    sample: "ORB-2042",
    defaultSpan: 12,
  },
  salesEnabled: {
    label: { de: "Verkauf aktiv", en: "Sales enabled" },
    category: release,
    control: "checkbox",
    dataType: "boolean",
    sample: "true",
  },
  purchasingEnabled: {
    label: { de: "Einkauf aktiv", en: "Purchasing enabled" },
    category: release,
    control: "checkbox",
    dataType: "boolean",
    sample: "true",
  },
  stockMode: {
    label: { de: "Bestandsführung", en: "Inventory tracking" },
    category: release,
    control: "select",
    dataType: "enum",
    sample: "Stock tracked",
  },
  taxClassId: {
    label: { de: "Steuerklasse", en: "Tax class" },
    category: commercial,
    control: "reference",
    dataType: "reference",
    sample: "STANDARD",
  },
  originCountry: {
    label: { de: "Ursprungsland", en: "Country of origin" },
    category: commercial,
    control: "select",
    dataType: "enum",
    sample: "DE",
  },
  customsCode: {
    label: { de: "Zolltarifnummer", en: "Customs classification code" },
    category: commercial,
    control: "text",
    dataType: "string",
    sample: "84733080",
  },
  customsSystem: {
    label: { de: "Zollsystem", en: "Customs classification system" },
    category: commercial,
    control: "text",
    dataType: "string",
    sample: "HS",
  },
  internalNote: {
    label: { de: "Interne Bemerkung", en: "Internal note" },
    category: internal,
    control: "text",
    dataType: "string",
    sample: "Fictional note for layout preview",
    defaultSpan: 12,
  },
} as const satisfies Record<
  string,
  Pick<StudioField, "label" | "category" | "control" | "dataType" | "sample"> &
    Partial<Pick<StudioField, "defaultSpan">>
>;

export type ArticleAdditionalStudioMasterKey = keyof typeof additionalMaster;

export const articleAdditionalStudioMasterKeys = Object.keys(
  additionalMaster,
) as ArticleAdditionalStudioMasterKey[];

export function articleFullMasterFieldId<
  const Key extends ArticleAdditionalStudioMasterKey | "condition",
>(key: Key) {
  return `erp.article.${key}` as const;
}

const additionalFields = articleAdditionalStudioMasterKeys.map(
  (key) =>
    ({
      id: articleFullMasterFieldId(key),
      module: "inventory",
      entity: "article",
      binding: `master.${key}`,
      defaultSpan: 6 as const,
      allowedSpans: studioSpans,
      requiredIn: [],
      readOnlyIn: ["view"],
      modes: ["view", "edit"],
      readPermission: "inventory.read",
      writePermission: "inventory.write",
      introducedIn: 3,
      status: "active",
      ...additionalMaster[key],
    }) as const satisfies StudioField,
);

const additionalMasterById = new Map<string, ArticleAdditionalStudioMasterKey>(
  articleAdditionalStudioMasterKeys.map((key) => [
    articleFullMasterFieldId(key),
    key,
  ]),
);

export function articleAdditionalStudioMasterKey(fieldId: string) {
  return additionalMasterById.get(fieldId);
}

export const fullArticleStudioFields = [
  ...articleStudioFields,
  ...additionalFields,
] as const satisfies readonly StudioField[];
