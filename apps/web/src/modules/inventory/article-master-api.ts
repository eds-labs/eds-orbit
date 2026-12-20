import { patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { ArticleDetail } from "./api";

export const articleTypes = ["stock", "packaging", "service", "bundle"] as const;
export type ArticleType = (typeof articleTypes)[number];
export const articleLifecycles = [
  "draft",
  "active",
  "discontinued",
  "inactive",
  "archived",
] as const;
export type ArticleLifecycle = (typeof articleLifecycles)[number];
export const articleConditions = [
  "unknown",
  "new",
  "used",
  "b-stock",
  "refurbished",
  "display",
] as const;
export type ArticleCondition = (typeof articleConditions)[number];
export type ArticleStockMode = "tracked" | "none";
export const articleQualities = ["complete", "incomplete", "conflict"] as const;
export type ArticleQuality = (typeof articleQualities)[number];

export type ArticleMaster = {
  articleType: ArticleType;
  lifecycle: ArticleLifecycle;
  salesEnabled: boolean;
  purchasingEnabled: boolean;
  stockMode: ArticleStockMode;
  releasedAt: string | null;
  releaseDate: string | null;
  discontinueDate: string | null;
  condition: ArticleCondition;
  successorArticleId: string | null;
  originCountry: string | null;
  customsCode: string | null;
  customsSystem: string | null;
  taxClassId: string | null;
  internalNote: string | null;
  taxClass: Pick<TaxClass, "id" | "code" | "name" | "active"> | null;
  successor: { id: string; sku: string; name: string } | null;
  eligibility: ArticleOperations;
  projectDay: string;
};

export const articleMasterFields = [
  "articleType",
  "salesEnabled",
  "purchasingEnabled",
  "stockMode",
  "releaseDate",
  "discontinueDate",
  "condition",
  "successorArticleId",
  "originCountry",
  "customsCode",
  "customsSystem",
  "taxClassId",
  "internalNote",
] as const;
export type ArticleMasterField = (typeof articleMasterFields)[number];
export type ArticleMasterPatch = Partial<
  Pick<ArticleMaster, ArticleMasterField>
>;

export const initialArticleMaster: ArticleMaster = {
  articleType: "stock",
  lifecycle: "draft",
  stockMode: "tracked",
  salesEnabled: true,
  purchasingEnabled: true,
  releasedAt: null,
  releaseDate: null,
  discontinueDate: null,
  condition: "unknown",
  successorArticleId: null,
  originCountry: null,
  customsCode: null,
  customsSystem: null,
  taxClassId: null,
  internalNote: null,
  taxClass: null,
  successor: null,
  eligibility: {
    sale: "ARTICLE_NOT_OPERATIONAL",
    purchase: "ARTICLE_NOT_OPERATIONAL",
    stock: "ARTICLE_NOT_OPERATIONAL",
  },
  projectDay: "",
};

export type TaxClass = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  version: number;
  managedKind?: "standard" | "reduced" | null;
  pricePreviewTaxBasisPoints?: number | null;
};

export function taxClassLabel(
  { code, name, active, managedKind }: Pick<TaxClass, "code" | "name" | "active" | "managedKind">,
  locale: Locale,
) {
  const title =
    managedKind === "standard"
      ? "Standard"
      : managedKind === "reduced"
        ? locale === "de" ? "Ermäßigt" : "Reduced"
        : code + " · " + name;
  return title + (active ? "" : locale === "de" ? " · Archiviert" : " · Archived");
}

export const taxClassesPath = (base: string) => base + "/tax-classes";
export const createTaxClass = (
  base: string,
  fields: { code: string; name: string; pricePreviewTaxBasisPoints?: number | null },
) => post<TaxClass>(taxClassesPath(base), fields);
export const patchTaxClass = (
  base: string,
  id: string,
  fields: {
    version: number;
    name?: string;
    active?: boolean;
    pricePreviewTaxBasisPoints?: number | null;
  },
) =>
  patch<TaxClass>(taxClassesPath(base) + "/" + encodeURIComponent(id), fields);

export type ArticleOperations = {
  sale: string | null;
  purchase: string | null;
  stock: string | null;
};

export const articleStatusTargets: Record<
  ArticleLifecycle,
  readonly ArticleLifecycle[]
> = {
  draft: ["active", "archived"],
  active: ["discontinued", "inactive", "archived"],
  discontinued: ["active", "inactive", "archived"],
  inactive: ["active", "archived"],
  archived: ["inactive"],
};

export type ArticleStatusImpact = {
  current: ArticleLifecycle;
  target: ArticleLifecycle;
  version: number;
  allowed: boolean;
  blockers: string[];
  impact: {
    positions: number;
    nonzeroPositions: number;
    reservations: number;
    pendingAcceptedOffers: number;
    openOrders: number;
    pendingDeliveries: number;
    shipments: number;
    documentReferences: number;
    variantMembership: boolean;
  };
};

export const articleLifecycleImpactPath = (
  base: string,
  articleId: string,
  target: ArticleLifecycle,
) =>
  base +
  "/articles/" +
  encodeURIComponent(articleId) +
  "/lifecycle-impact?" +
  new URLSearchParams({ target });

export const changeArticleStatus = (
  base: string,
  articleId: string,
  version: number,
  target: ArticleLifecycle,
) =>
  post<ArticleDetail>(
    base + "/articles/" + encodeURIComponent(articleId) + "/lifecycle",
    {
      version,
      target,
    },
  );

export type ArticleMasterFilters = Partial<{
  articleType: ArticleType;
  lifecycle: ArticleLifecycle;
  condition: ArticleCondition;
  salesEnabled: boolean;
  purchasingEnabled: boolean;
  stockMode: ArticleStockMode;
  taxClassId: string;
  originCountry: string;
  customsCode: string;
  releaseDate: string;
  discontinueDate: string;
  quality: ArticleQuality;
}>;

export const articleMasterColumns = [
  "articleType",
  "lifecycle",
  "condition",
  "salesEnabled",
  "purchasingEnabled",
  "stockMode",
  "taxClassId",
  "originCountry",
  "customsCode",
  "releaseDate",
  "discontinueDate",
  "attributeQuality",
] as const;
export type ArticleMasterColumn = (typeof articleMasterColumns)[number];

const fieldLabels = {
  articleType: { de: "Artikeltyp", en: "Item type" },
  lifecycle: { de: "Artikelstatus", en: "Item status" },
  salesEnabled: { de: "Verkauf aktiv", en: "Sales enabled" },
  purchasingEnabled: { de: "Einkauf aktiv", en: "Purchasing enabled" },
  stockMode: { de: "Bestandsführung", en: "Inventory tracking" },
  releaseDate: { de: "Erscheinungsdatum", en: "Release date" },
  discontinueDate: { de: "Auslaufdatum", en: "Discontinuation date" },
  condition: { de: "Artikelzustand", en: "Item condition" },
  successorArticleId: { de: "Nachfolgeartikel", en: "Successor item" },
  originCountry: { de: "Ursprungsland", en: "Country of origin" },
  customsCode: { de: "Zolltarifnummer", en: "Customs classification code" },
  customsSystem: { de: "Zollsystem", en: "Customs classification system" },
  taxClassId: { de: "Steuerklasse", en: "Tax class" },
  internalNote: { de: "Interne Bemerkung", en: "Internal note" },
  attributeQuality: { de: "Datenvollständigkeit", en: "Data completeness" },
} satisfies Record<
  ArticleMasterField | "lifecycle" | "attributeQuality",
  Record<Locale, string>
>;

export function masterFieldLabel(
  field: keyof typeof fieldLabels,
  locale: Locale,
) {
  return fieldLabels[field][locale];
}

const masterValues = {
  stock: { de: "Lagerartikel", en: "Stock item" },
  packaging: { de: "Verpackungsmaterial", en: "Packaging material" },
  service: { de: "Dienstleistung", en: "Service" },
  bundle: { de: "Handelsset / Stückliste", en: "Trade bundle / bill of materials" },
  draft: { de: "Entwurf", en: "Draft" },
  active: { de: "Aktiv", en: "Active" },
  discontinued: { de: "Auslaufend", en: "Discontinuing" },
  inactive: { de: "Inaktiv", en: "Inactive" },
  archived: { de: "Archiviert", en: "Archived" },
  tracked: { de: "Bestandsgeführt", en: "Stock tracked" },
  none: { de: "Ohne Bestandsführung", en: "No stock tracking" },
  unknown: { de: "Nicht klassifiziert", en: "Unclassified" },
  new: { de: "Neu", en: "New" },
  used: { de: "Gebraucht", en: "Used" },
  "b-stock": { de: "B-Ware", en: "B-stock" },
  refurbished: { de: "Generalüberholt", en: "Refurbished" },
  display: { de: "Ausstellungsstück", en: "Display item" },
  complete: { de: "Vollständig", en: "Complete" },
  incomplete: { de: "Unvollständig", en: "Incomplete" },
  conflict: { de: "Konflikt", en: "Conflict" },
} satisfies Record<
  | ArticleType
  | ArticleLifecycle
  | ArticleStockMode
  | ArticleCondition
  | ArticleQuality,
  Record<Locale, string>
>;

export function masterValueLabel(
  value: keyof typeof masterValues,
  locale: Locale,
) {
  return masterValues[value]?.[locale] ?? value;
}

export function countryLabel(country: string, locale: Locale) {
  if (!/^[A-Z]{2}$/.test(country)) return country;
  const name = new Intl.DisplayNames([locale], {
    type: "region",
    fallback: "none",
  }).of(country);
  return name ? country + " · " + name : country;
}

export function articleMasterMessage(code: string, locale: Locale) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const messages: Record<string, string> = {
    ARTICLE_LIFECYCLE_TRANSITION: L(
      "Dieser Statuswechsel ist für den aktuellen Artikelstatus nicht zulässig.",
      "This change is unavailable from the current status.",
    ),
    ARTICLE_LIFECYCLE_IMPACT: L(
      "Offene Vorgänge oder Lagerbestände verhindern diesen Statuswechsel.",
      "Open operations or stock balances prevent this change.",
    ),
    ARTICLE_ACTIVATION_MASTER: L(
      "Prüfe Artikelnummer, Bezeichnung und Basiseinheit.",
      "Review the SKU, name and base unit.",
    ),
    ARTICLE_MASTER_CUSTOMS_FORMAT: L(
      "Verwende für Zollangaben bis zu 40 Buchstaben, Ziffern, Leerzeichen, Punkte oder Bindestriche.",
      "Use up to 40 letters, digits, spaces, periods or hyphens for customs information.",
    ),
    ARTICLE_CUSTOMS_CODE_REQUIRED: L(
      "Gib für das Zollsystem eine Zolltarifnummer an.",
      "Enter a customs code for the selected classification system.",
    ),
    INVENTORY_BOM_NO_ACTIVE_VERSION: L(
      "Aktiviere zuerst eine gültige Stücklistenversion.",
      "Activate a valid bill of materials version first.",
    ),
    INVENTORY_BOM_COMPONENT_IN_USE: L(
      "Dieser Artikel wird in einer aktiven Stückliste verwendet.",
      "This item is used in an active bill of materials.",
    ),
    ARTICLE_ACTIVATION_QUALITY: L(
      "Prüfe die Basiseinheit und vervollständige die erforderlichen Merkmale.",
      "Review the base unit and complete the required attributes.",
    ),
    ARTICLE_STOCK_MODE_IN_USE: L(
      "Vorhandene Lagerbestände oder offene Vorgänge verhindern die Änderung der Bestandsführung.",
      "Stock balances or open operations prevent changes to inventory tracking.",
    ),
    ARTICLE_TYPE_STOCK_MODE: L(
      "Wähle die zum Artikeltyp passende Bestandsführung. Dienstleistungen haben keinen physischen Bestand.",
      "Choose inventory tracking that matches the item type. Services have no physical stock.",
    ),
    ARTICLE_SUCCESSOR_CYCLE: L(
      "Dieser Nachfolgeartikel würde einen Kreis in der Nachfolgekette bilden.",
      "This successor would create a cycle.",
    ),
    ARTICLE_SUCCESSOR_INVALID: L(
      "Wähle einen anderen Artikel aus diesem Projekt als Nachfolger.",
      "Choose a different item in this project as the successor.",
    ),
    ARTICLE_MASTER_DATE_ORDER: L(
      "Das Auslaufdatum muss am oder nach dem Erscheinungsdatum liegen.",
      "The discontinuation date must be on or after the release date.",
    ),
    ARTICLE_ORIGIN_COUNTRY_INVALID: L(
      "Wähle einen gültigen Ländercode für das Ursprungsland.",
      "Choose a valid country of origin.",
    ),
    ARTICLE_TAX_CLASS_INVALID: L(
      "Die gewählte Steuerklasse ist in diesem Projekt nicht verfügbar.",
      "The selected tax class is unavailable in this project.",
    ),
    ARTICLE_TAX_CLASS_INACTIVE: L(
      "Wähle eine aktive Steuerklasse.",
      "Choose an active tax class.",
    ),
    ARTICLE_SALE_DISABLED: L(
      "Die Verkaufsfreigabe ist ausgeschaltet.",
      "Sales are disabled.",
    ),
    ARTICLE_PURCHASE_DISABLED: L(
      "Die Einkaufsfreigabe ist ausgeschaltet.",
      "Purchasing is disabled.",
    ),
    ARTICLE_STOCK_DISABLED: L(
      "Dieser Artikel verwendet keine physische Bestandsführung.",
      "This item does not use physical stock tracking.",
    ),
    ARTICLE_NOT_OPERATIONAL: L(
      "Der Artikelstatus lässt keine neuen Vorgänge zu.",
      "The current status prevents new operations.",
    ),
    ARTICLE_VERSION_CONFLICT: L(
      "Der Artikel wurde inzwischen geändert. Lade den aktuellen Stand und prüfe die Auswirkungen erneut.",
      "The item changed while you were editing. Reload its current state and review the impact again.",
    ),
    ERP_TAX_CLASS_CODE_CONFLICT: L(
      "Dieser Steuerklassencode ist im Projekt bereits vergeben.",
      "This tax class code is already assigned in the project.",
    ),
    ERP_TAX_CLASS_VERSION_CONFLICT: L(
      "Die Steuerklasse wurde inzwischen geändert. Lade den aktuellen Stand.",
      "The tax class changed while you were editing. Reload its current state.",
    ),
  };
  return (
    messages[code] ??
    L(
      "Prüfe die Eingaben und versuche es erneut.",
      "Review the fields and try again.",
    )
  );
}

export function formatArticleDay(day: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(day + "T00:00:00Z"));
}

export function masterStoredValueLabel(
  master: ArticleMaster,
  field: ArticleMasterField,
  locale: Locale,
): string {
  const value = master[field];
  if (value === null) return "—";
  if (typeof value === "boolean")
    return value
      ? locale === "de"
        ? "Ja"
        : "Yes"
      : locale === "de"
        ? "Nein"
        : "No";
  switch (field) {
    case "articleType":
      return masterValueLabel(master.articleType, locale);
    case "condition":
      return masterValueLabel(master.condition, locale);
    case "stockMode":
      return masterValueLabel(master.stockMode, locale);
    case "releaseDate":
    case "discontinueDate":
      return formatArticleDay(value, locale);
    case "originCountry":
      return countryLabel(value, locale);
    case "successorArticleId":
      return master.successor
        ? master.successor.sku + " · " + master.successor.name
        : "—";
    case "taxClassId":
      return master.taxClass
        ? master.taxClass.code + " · " + master.taxClass.name
        : "—";
    default:
      return value;
  }
}
