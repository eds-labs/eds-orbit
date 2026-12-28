import type { Locale } from "@/lib/i18n";
import type {
  ErpTransferDataset,
  ErpTransferField,
} from "@/platform/erp/navigation";

export type Label = string | Record<Locale, string>;
export type Translate = (de: string, en: string) => string;
export type Field = ErpTransferField;
export type Dataset = ErpTransferDataset;
export type Delimiter = ";" | "," | "tab";
export type Mapping = Record<string, string>;
export type Inspection = {
  delimiter: Delimiter;
  headers: string[];
  rows: string[][];
  rowCount: number;
  mappingAi?: { receipt: string; columns: number[] };
};
export type MappingSuggestion = {
  column: number;
  field: string | null;
  status: "suggested" | "ambiguous";
};

export type RowStatus = "new" | "update" | "unchanged" | "book" | "error";
export type Counts = Record<RowStatus, number>;
export type Change = {
  field: string;
  before: string | null;
  after: string | null;
};
export type Issue = {
  field?: string;
  message: string;
  severity?: "warning" | "error";
};
export type PreviewRow = {
  line: number;
  key: string;
  status: RowStatus;
  changes: Change[];
  issues: Issue[];
};
export type Preview = {
  previewId: string | null;
  rows: PreviewRow[];
  counts: Counts;
};
export type ImportResult = { counts: Counts; applied: number };
export type TemplateSettings = {
  delimiter?: Delimiter;
  mapping: Mapping;
  clearEmpty: boolean;
  spreadsheetEscaped?: boolean;
  sourceSystem?: string;
};
export type Template = TemplateSettings & {
  id: string;
  name: string;
  dataset: string;
};

export function localized(label: Label, locale: Locale): string {
  return typeof label === "string" ? label : label[locale];
}

const germanFields: Record<string, string> = {
  sourceId: "Externe Datensatz-ID",
  orbitId: "Orbit-Datensatz-ID",
  partnerId: "Orbit-Geschäftspartner-ID",
  code: "Code",
  name: "Name",
  description: "Beschreibung",
  active: "Aktiv",
  number: "Orbit-Geschäftspartnernummer",
  kind: "Geschäftspartnertyp (business / person)",
  legalForm: "Rechtsform",
  industry: "Branche",
  groupCode: "Kundengruppencode",
  defaultCurrency: "Standardwährung",
  customerSince: "Kunde seit (JJJJ-MM-TT)",
  registryNumber: "Registernummer",
  registryCountry: "Registerland",
  registryAuthority: "Registerbehörde",
  ownCustomerNumber: "Eigene Kundennummer beim Lieferanten",
  defaultLeadTimeDays: "Lieferzeit in Tagen",
  defaultPurchaseCurrency: "Einkaufswährung",
  categoryNumber: "Kategorienummer",
  parentNumber: "Übergeordnete Kategorienummer",
  sortOrder: "Sortierreihenfolge",
  sku: "Artikelnummer (SKU)",
  baseUnitCode: "Basismengeneinheit",
  categoryNumbers: "Kategorienummern (mit | getrennt)",
  primaryCategoryNumber: "Hauptkategorienummer",
  currency: "Währung",
  unit: "Preiseinheit",
  net: "Nettopreis",
  validFrom: "Gültig ab",
  validUntil: "Gültig bis",
  location: "Lager",
  quantity: "Zielbestand",
  movementQuantity: "Buchungsmenge",
  articleSku: "Artikelnummer (SKU)",
  supplierNumber: "Lieferantennummer",
  supplierSku: "Lieferantenartikelnummer",
  groupName: "Name der neuen Variantengruppe",
  options: "Variantenoptionen (Merkmal=Option, mit | getrennt)",
  listCode: "Verkaufspreislistencode",
  supplierLabel: "Lieferantenartikelname",
  supplierOrbitId: "Orbit-Lieferanten-ID",
  supplierSourceId: "Externe Lieferanten-ID",
  supplierSourceSystem: "Quellsystem des Lieferanten",
  packagingUnitCode: "Verpackungseinheit",
  leadTimeDays: "Lieferzeit in Tagen",
  productUrl: "Produkt-URL",
  parentSku: "Stammartikelnummer",
  variantSku: "Variantennummer",
  reason: "Buchungsgrund",
};

export function transferFieldLabel(field: Field, locale: Locale): string {
  if (typeof field.label !== "string" || locale !== "de")
    return localized(field.label, locale);
  if (field.key === "groupCode" && field.label === "Variant group code")
    return "Variantengruppencode";
  return germanFields[field.key] ?? field.label;
}

export function autoMapping(headers: string[], fields: Field[]): Mapping {
  const folded = (text: string) => text.trim().toLowerCase();
  return Object.fromEntries(
    fields.flatMap((field) => {
      const match = headers.filter((header) =>
        [
          field.key,
          transferFieldLabel(field, "de"),
          transferFieldLabel(field, "en"),
        ]
          .map(folded)
          .includes(folded(header)),
      );
      return match.length === 1 ? [[field.key, match[0]]] : [];
    }),
  );
}

const issueLabels: Record<string, [string, string]> = {
  ERP_CSV_AI_INSPECTION_EXPIRED: [
    "Lies die CSV-Datei erneut ein oder ordne die Spalten manuell zu.",
    "Read the CSV file again or map the columns manually.",
  ],
  ERP_CSV_AI_SELECTION_INVALID: [
    "Die Auswahl hat sich geändert. Lies die CSV-Datei erneut ein.",
    "The selection has changed. Read the CSV file again.",
  ],
  ERP_CSV_AI_ALREADY_REQUESTED: [
    "Für diese Prüfung wurde die KI bereits angefragt. Du kannst die Spalten manuell zuordnen.",
    "AI has already been requested for this inspection. You can map the columns manually.",
  ],
  ERP_CSV_AI_OUTCOME_UNKNOWN: [
    "Die KI-Anfrage hat kein eindeutiges Ergebnis geliefert. Du kannst die Spalten manuell zuordnen.",
    "The AI request returned no definitive result. You can map the columns manually.",
  ],
  ERP_CSV_AI_UNAVAILABLE: [
    "KI-Vorschläge sind gerade nicht verfügbar. Du kannst die Spalten manuell zuordnen.",
    "AI suggestions are unavailable. You can map the columns manually.",
  ],
  ERP_CSV_TOO_LARGE: [
    "Die CSV-Datei darf höchstens 512 KiB groß sein.",
    "The CSV file may be at most 512 KiB.",
  ],
  ERP_CSV_TOO_MANY_ROWS: [
    "Ein Import darf höchstens 500 Datenzeilen enthalten.",
    "An import can contain at most 500 data rows.",
  ],
  ERP_CSV_NO_DATA: [
    "Die Datei enthält keine Datenzeilen.",
    "The file contains no data rows.",
  ],
  ERP_CSV_INVALID_FORMAT: [
    "Das CSV-Format stimmt nicht mit der Einstellung überein.",
    "The file does not match the CSV format setting.",
  ],
  ERP_CSV_INVALID_HEADER: [
    "Die CSV-Kopfzeile ist leer, mehrdeutig oder zu breit.",
    "The CSV header is empty, ambiguous, or too wide.",
  ],
  ERP_CSV_INVALID_MAPPING: [
    "Mindestens eine Feldzuordnung ist ungültig.",
    "At least one field mapping is invalid.",
  ],
  ERP_CSV_DUPLICATE_TARGET: [
    "Mehrere Zeilen beziehen sich auf denselben Orbit-Datensatz.",
    "Multiple rows target the same Orbit record.",
  ],
  ERP_CSV_DUPLICATE_SOURCE_ID: [
    "Die externe Datensatz-ID steht mehrfach in der Datei.",
    "The external record ID appears more than once in the file.",
  ],
  ERP_CSV_SOURCE_ID_REQUIRED: [
    "Für diese Zeile fehlt die externe Datensatz-ID.",
    "This row is missing its external record ID.",
  ],
  ERP_CSV_SOURCE_ID_CONFLICT: [
    "Die externe ID gehört zu einem anderen Orbit-Datensatz.",
    "The external ID belongs to another Orbit record.",
  ],
  ERP_CSV_TEMPLATE_LIMIT: [
    "Für diesen Datentyp sind bereits 100 Vorlagen gespeichert.",
    "This data type already has 100 saved templates.",
  ],
  ERP_CSV_EXPORT_LIMIT: [
    "Der Export ist auf 5.000 Datensätze begrenzt.",
    "An export can contain at most 5,000 records.",
  ],
  ERP_TRANSFER_EXPORT_LIMIT: [
    "Der Export ist auf 5.000 Datensätze begrenzt.",
    "An export can contain at most 5,000 records.",
  ],
  ERP_TRANSFER_AMBIGUOUS_MATCH: [
    "Der Datensatz ist nicht eindeutig. Wähle eine eindeutige Referenz.",
    "The record is ambiguous. Use a unique reference.",
  ],
  ERP_TRANSFER_CATEGORY_NOT_FOUND: [
    "Die Kategorie wurde nicht gefunden. Prüfe die Kategorienummer.",
    "The category was not found. Check the category number.",
  ],
  ERP_TRANSFER_CUSTOMER_GROUP_UNAVAILABLE: [
    "Die Kundengruppe wurde nicht gefunden oder ist inaktiv.",
    "The customer group was not found or is inactive.",
  ],
  ERP_TRANSFER_REFERENCE_NOT_FOUND: [
    "Der referenzierte Orbit-Datensatz wurde nicht gefunden.",
    "The referenced Orbit record was not found.",
  ],
  ERP_TRANSFER_SUPPLIER_REFERENCE_NOT_FOUND: [
    "Der Lieferant wurde nicht gefunden. Prüfe die Lieferantennummer.",
    "The supplier was not found. Check the supplier number.",
  ],
  ERP_TRANSFER_SUPPLIER_REFERENCE_REQUIRED: [
    "Gib eine eindeutige Lieferantenreferenz an.",
    "Enter a unique supplier reference.",
  ],
  ERP_TRANSFER_SUPPLIER_INACTIVE: [
    "Der Lieferant ist inaktiv.",
    "The supplier is inactive.",
  ],
  ERP_TRANSFER_SUPPLIER_SOURCE_ID_REQUIRED: [
    "Gib die externe Lieferanten-ID und ihr Quellsystem zusammen an.",
    "Set both the external supplier ID and its source system.",
  ],
  ERP_TRANSFER_SUPPLIER_SOURCE_REQUIRED: [
    "Lege zuerst die Bezugsquelle für diesen Artikel und Lieferanten an.",
    "Create a supplier source for this article and supplier first.",
  ],
  ERP_TRANSFER_ARTICLE_REQUIRED: [
    "Der Artikel wurde nicht gefunden. Prüfe die Artikelnummer.",
    "The article was not found. Check the article number.",
  ],
  ERP_TRANSFER_ARTICLE_AMBIGUOUS: [
    "Die Artikelreferenz ist mehrdeutig. Verwende eine eindeutige Artikelnummer.",
    "The article reference is ambiguous. Use a unique SKU.",
  ],
  ERP_TRANSFER_ARTICLE_UNIT_IMMUTABLE: [
    "Die Basismengeneinheit dieses Artikels kann beim Import nicht geändert werden.",
    "This article’s base unit cannot be changed during import.",
  ],
  ERP_TRANSFER_ARTICLE_LIFECYCLE_CHANGE_UNSUPPORTED: [
    "Ändere den gewünschten Artikelstatus in der Artikelverwaltung.",
    "Change the requested status in the article workspace.",
  ],
  ERP_TRANSFER_IDENTITY_IMMUTABLE: [
    "Die Datensatznummer kann beim Import nicht geändert werden.",
    "The record number cannot be changed during import.",
  ],
  ERP_TRANSFER_SKU_CONFLICT: [
    "Die Artikelnummer ist bereits vergeben.",
    "The SKU is already in use.",
  ],
  ERP_TRANSFER_GTIN_CONFLICT: [
    "Die GTIN ist bereits vergeben.",
    "The GTIN is already in use.",
  ],
  ERP_TRANSFER_USE_VARIANT_DATASET: [
    "Wähle für diese Zeile den Datentyp Artikelvarianten.",
    "Use the article variants data type for this row.",
  ],
  ERP_TRANSFER_VARIANT_ARTICLE_REQUIRED: [
    "Der Stammartikel für die Variante wurde nicht gefunden.",
    "The parent article for the variant was not found.",
  ],
  ERP_TRANSFER_VARIANT_AXIS_UNAVAILABLE: [
    "Das Variantenmerkmal ist für die Variantengruppe nicht verfügbar.",
    "The variant attribute is unavailable in this variant group.",
  ],
  ERP_TRANSFER_VARIANT_GROUP_CONFLICT: [
    "Die angegebene Variantengruppe passt nicht zum Stammartikel.",
    "The variant group does not match the parent article.",
  ],
  ERP_TRANSFER_VARIANT_GROUP_IMMUTABLE: [
    "Ändere die Variantengruppe in der Artikelverwaltung.",
    "Change the variant group in the article workspace.",
  ],
  ERP_TRANSFER_VARIANT_OPTIONS_IMMUTABLE: [
    "Ändere die vorhandenen Variantenoptionen in der Artikelverwaltung.",
    "Change the existing variant options in the article workspace.",
  ],
  ERP_TRANSFER_VARIANT_OPTIONS_INVALID: [
    "Die Kombination der Variantenoptionen ist ungültig.",
    "The variant option combination is invalid.",
  ],
  ERP_TRANSFER_VARIANT_OPTION_UNAVAILABLE: [
    "Eine Variantenoption ist für dieses Merkmal nicht verfügbar.",
    "A variant option is unavailable for this attribute.",
  ],
  ERP_TRANSFER_OPENING_STOCK_HAS_HISTORY: [
    "Für diese Lagerposition gibt es bereits Buchungen. Wähle Bestandskorrekturen.",
    "This stock position already has movements. Choose stock corrections.",
  ],
  ERP_TRANSFER_STOCK_POSITION_REQUIRED: [
    "Die Lagerposition wurde nicht gefunden. Prüfe Lager und Artikelnummer.",
    "The stock position was not found. Check the warehouse and SKU.",
  ],
  ERP_TRANSFER_STOCK_DELTA_LIMIT: [
    "Die Differenz überschreitet die erlaubte Buchungsmenge.",
    "The difference exceeds the allowed movement quantity.",
  ],
  ERP_TRANSFER_STOCK_STALE: [
    "Der Lagerbestand hat sich geändert. Führe einen neuen Testlauf durch.",
    "The stock changed. Run another test.",
  ],
  ERP_TRANSFER_PRICE_STALE: [
    "Der Preisstand hat sich geändert. Führe einen neuen Testlauf durch.",
    "The price data changed. Run another test.",
  ],
  ERP_TRANSFER_PRICE_AMBIGUOUS: [
    "Mehrere Preispositionen passen zu dieser Zeile. Prüfe Referenz und Gültigkeit.",
    "Multiple prices match this row. Check the reference and validity.",
  ],
  ERP_TRANSFER_PRICE_BLOCKED: [
    "Die Preisänderung ist nach den Preisregeln in Orbit blockiert.",
    "Orbit pricing rules block this change.",
  ],
  ERP_TRANSFER_PRICE_WARNING: [
    "Prüfe die Preisänderung vor der Freigabe.",
    "Review the price change before approval.",
  ],
  ERP_TRANSFER_SALES_PRICE_LIST_REQUIRED: [
    "Die Verkaufspreisliste fehlt oder ist nicht verfügbar.",
    "The sales price list is missing or unavailable.",
  ],
  PROJECT_PAUSED: ["Das Projekt ist pausiert.", "The project is paused."],
  FORBIDDEN: [
    "Für diesen Vorgang fehlt die Berechtigung.",
    "You do not have permission for this operation.",
  ],
};

export function transferIssue(message: string, L: Translate): string {
  const key = message.replaceAll(" ", "_");
  return Object.hasOwn(issueLabels, key) ? L(...issueLabels[key]) : message;
}

export function download(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
