import { salesPriceCurrency } from "../../schemas/src/sales-pricing.ts";
import { supplierStudioTables } from "./purchasing-supplier.ts";
import { salesOrderListTable } from "./sales-order-list.ts";
import { salesOfferListTable } from "./sales-offer-list.ts";
import { salesDeliveryListTable } from "./sales-deliveries.ts";
import { salesBacklogTable } from "./sales-backlog.ts";
import { salesCockpitTable } from "./sales-cockpit.ts";
import { salesInvoiceListTable } from "./sales-invoices.ts";
import { salesOrderConfirmationTable } from "./sales-order-confirmation.ts";
import { dispatchListTable } from "./logistics-dispatch.ts";
import { logisticsReturnListTable } from "./logistics-returns.ts";
import { customerListTable } from "./sales-customer.ts";
import type { StudioText } from "./layout.ts";
import {
  studioTableDefaultOptions,
  studioTableDensities,
  studioTableDirections,
  type StudioTableColumn,
  type StudioTableDefinition,
  type StudioTableFilter,
  type StudioTableFormat,
  type StudioTableRenderer,
} from "./table.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const identity = text("Identifikation", "Identification");
const classification = text("Klassifizierung", "Classification");
const stock = text("Lager", "Stock");
const master = text("Stammdaten", "Master data");
const commercial = text("Kaufmännisch", "Commercial");
const bundles = text("Handelssets", "Bundles");
const content = text("Inhalt", "Content");
const media = text("Medien", "Media");
const logistics = text("Artikel-Logistik", "Article logistics");
const audit = text("Verlauf", "History");

const tableFeatures = {
  pinning: true,
  densities: studioTableDensities,
  multipleSort: false,
  exports: [],
} satisfies StudioTableDefinition["features"];

const formatsFor: Partial<
  Record<StudioTableRenderer, readonly StudioTableFormat[]>
> = {
  text: ["default", "truncate", "wrap"],
  multiline: ["default", "truncate", "wrap"],
  reference: ["default", "truncate", "wrap"],
  quantity: ["default", "number"],
  date: ["default", "short", "long"],
  dateTime: ["default", "short", "long"],
  image: ["default", "small", "medium"],
};

type NativeColumn = Pick<
  StudioTableColumn,
  "id" | "label" | "category" | "dataType" | "sample"
> &
  Partial<
    Pick<
      StudioTableColumn,
      | "description"
      | "fieldId"
      | "appendToStoredLayouts"
      | "defaultWidth"
      | "defaultVisible"
      | "sortable"
      | "filterable"
      | "protected"
      | "status"
      | "requiresPermissions"
      | "permission"
      | "license"
    >
  >;

function nativeColumn(
  id: string,
  label: StudioText,
  category: StudioText,
  dataType: StudioTableRenderer,
  sample: StudioTableColumn["sample"],
  options: Omit<
    Partial<NativeColumn>,
    "id" | "label" | "category" | "dataType" | "sample"
  > = {},
): NativeColumn {
  return { id, label, category, dataType, sample, ...options };
}

function registeredView(
  meta: Omit<
    StudioTableDefinition,
    "schemaVersion" | "columns" | "sorts" | "standardLayout"
  >,
  entries: readonly NativeColumn[],
  standardSort?: string,
): StudioTableDefinition {
  const columns = entries.map(
    (entry, defaultPosition) =>
      ({
        defaultWidth: 170,
        minWidth: 80,
        maxWidth: 600,
        defaultVisible: false,
        defaultPosition,
        sortable: true,
        filterable: false,
        fixable: meta.features.pinning,
        exportable: false,
        introducedIn: 1,
        status: "active" as const,
        renderer: entry.dataType,
        formats: formatsFor[entry.dataType] ?? ["default"],
        description: text(
          `Spalte aus der Ansicht ${meta.label.de}.`,
          `Column from ${meta.label.en}.`,
        ),
        ...entry,
        tableId: meta.id,
      }) satisfies StudioTableColumn,
  );
  const active = columns.filter(({ status }) => status === "active");
  return {
    ...meta,
    schemaVersion: 1,
    columns,
    sorts: active.flatMap(({ id, label, sortable, permission, requiresPermissions, license }) =>
      sortable
        ? [
            {
              id,
              queryKey: id,
              label,
              directions: studioTableDirections,
              permission,
              requiresPermissions,
              license,
            },
          ]
        : [],
    ),
    standardLayout: {
      tableId: meta.id,
      schemaVersion: 1,
      columns: active.map(({ id, defaultVisible, defaultWidth }) => ({
        id,
        visible: defaultVisible,
        width: defaultWidth,
      })),
      sorting: standardSort ? [{ id: standardSort, direction: "asc" }] : [],
      filters: meta.filters.map(({ id, standardVisible }) => ({
        id,
        visible: standardVisible,
      })),
      options: { ...studioTableDefaultOptions },
    },
  };
}

function filter(
  id: string,
  label: StudioText,
  group: string,
  dataType: StudioTableFilter["dataType"],
  extras: Partial<
    Omit<StudioTableFilter, "id" | "label" | "group" | "dataType">
  > = {},
): StudioTableFilter {
  return {
    id,
    label,
    group,
    dataType,
    queryKey: id,
    operators:
      dataType === "text"
        ? ["contains"]
        : dataType === "references"
          ? ["in"]
          : ["equals"],
    standardVisible: ["search", "location", "category", "directory"].includes(
      group,
    ),
    ...extras,
  };
}

const filtered = { filterable: true };
const articleIdentity = nativeColumn(
  "sku",
  text("Artikelnummer", "Item number"),
  identity,
  "text",
  "ORB-1042",
  { fieldId: "erp.article.sku", defaultWidth: 140, defaultVisible: true },
);
const salesPriceRead = "sales.pricing.read";
const purchasePriceRead = "purchasing.prices.read";
const calculationRead = "sales.calculation.read";
const articlePriceCategory = text("Preise", "Prices");
const pagePriceDescription = text(
  "Preisprojektion für die aktuelle Artikelseite und den gewählten Preisstichtag.",
  "Prices projected for this article page and the selected effective date.",
);

function priceColumn(
  id: string,
  label: StudioText,
  permission: string,
  renderer: StudioTableRenderer = "currency",
  sample: StudioTableColumn["sample"] = "27.50",
) {
  return nativeColumn(id, label, articlePriceCategory, renderer, sample, {
    description: pagePriceDescription,
    appendToStoredLayouts: true,
    sortable: false,
    permission,
    ...(permission === calculationRead
      ? { requiresPermissions: [salesPriceRead, purchasePriceRead] }
      : {}),
  });
}

const articleColumns = [
  articleIdentity,
  nativeColumn(
    "name",
    text("Bezeichnung", "Name"),
    identity,
    "text",
    "Hydraulischer Drucksensor",
    {
      fieldId: "erp.article.name",
      defaultWidth: 285,
      defaultVisible: true,
      protected: true,
      ...filtered,
    },
  ),
  nativeColumn(
    "mainImage",
    text("Hauptbild", "Main image"),
    media,
    "image",
    null,
    { defaultWidth: 115, ...filtered },
  ),
  nativeColumn("onHand", text("Bestand", "On hand"), stock, "integer", 240, {
    defaultWidth: 110,
    defaultVisible: true,
  }),
  nativeColumn(
    "reserved",
    text("Reserviert", "Reserved"),
    stock,
    "integer",
    18,
    { defaultWidth: 112, defaultVisible: true },
  ),
  nativeColumn(
    "available",
    text("Verfügbar", "Available"),
    stock,
    "integer",
    222,
    { defaultWidth: 115, defaultVisible: true },
  ),
    nativeColumn("physicalOnHand", text("Physischer Bestand", "Physical stock"), stock, "integer", 250, { sortable: false, defaultWidth: 140 }),
    nativeColumn("inspectionOnHand", text("Prüfbestand", "Inspection stock"), stock, "integer", 10, { sortable: false, defaultWidth: 140 }),
    nativeColumn("blocked", text("Gesperrt", "Blocked"), stock, "integer", 4, { sortable: false, defaultWidth: 120 }),
    nativeColumn("publishable", text("Veröffentlichbar (lokal)", "Publishable (local)"), stock, "integer", 218, { sortable: false, defaultWidth: 170 }),
  nativeColumn(
    "ean",
    text("EAN / GTIN", "EAN / GTIN"),
    identity,
    "text",
    "4006381333931",
    { fieldId: "erp.article.gtin", defaultWidth: 160, ...filtered },
  ),
  nativeColumn("unit", text("Einheit", "Unit"), stock, "text", "pc", {
    fieldId: "erp.article.baseUnit",
    defaultWidth: 100,
  }),
  nativeColumn(
    "primaryCategoryName",
    text("Hauptkategorie", "Primary category"),
    classification,
    "reference",
    "Messtechnik",
    { defaultWidth: 175, ...filtered },
  ),
  nativeColumn(
    "manufacturerName",
    text("Hersteller", "Manufacturer"),
    classification,
    "reference",
    "Orbit Messtechnik",
    { fieldId: "erp.article.manufacturer", defaultWidth: 175, ...filtered },
  ),
  nativeColumn(
    "brandName",
    text("Marke", "Brand"),
    classification,
    "reference",
    "Orbit Industrial",
    { fieldId: "erp.article.brand", defaultWidth: 150, ...filtered },
  ),
  nativeColumn(
    "manufacturerPartNumber",
    text("Herstellerartikelnummer", "Manufacturer part number"),
    identity,
    "text",
    "PX-220",
    {
      fieldId: "erp.article.manufacturerPartNumber",
      defaultWidth: 168,
      ...filtered,
    },
  ),
  nativeColumn(
    "itemGroupNumber",
    text("Warengruppennummer", "Item group number"),
    classification,
    "text",
    "MES-01",
    { defaultWidth: 170, ...filtered },
  ),
  nativeColumn(
    "itemGroupName",
    text("Warengruppe", "Item group"),
    classification,
    "reference",
    "Sensorik",
    { defaultWidth: 190, ...filtered },
  ),
  nativeColumn(
    "tags",
    text("Tags", "Tags"),
    classification,
    "tags",
    ["Serie A", "Ersatzteil"],
    { defaultWidth: 220, ...filtered },
  ),
  nativeColumn(
    "articleType",
    text("Artikeltyp", "Item type"),
    master,
    "status",
    "stock",
    { fieldId: "erp.article.articleType", ...filtered },
  ),
  nativeColumn(
    "lifecycle",
    text("Artikelstatus", "Item status"),
    master,
    "status",
    "active",
    filtered,
  ),
  nativeColumn(
    "condition",
    text("Artikelzustand", "Item condition"),
    master,
    "status",
    "new",
    { fieldId: "erp.article.condition", ...filtered },
  ),
  nativeColumn(
    "salesEnabled",
    text("Verkauf aktiv", "Sales enabled"),
    commercial,
    "boolean",
    true,
    { fieldId: "erp.article.salesEnabled", ...filtered },
  ),
  nativeColumn(
    "purchasingEnabled",
    text("Einkauf aktiv", "Purchasing enabled"),
    commercial,
    "boolean",
    true,
    { fieldId: "erp.article.purchasingEnabled", ...filtered },
  ),
  nativeColumn(
    "stockMode",
    text("Bestandsführung", "Inventory tracking"),
    stock,
    "status",
    "tracked",
    { fieldId: "erp.article.stockMode", ...filtered },
  ),
  nativeColumn(
    "taxClassId",
    text("Steuerklasse", "Tax class"),
    commercial,
    "reference",
    "STANDARD",
    { fieldId: "erp.article.taxClassId", ...filtered },
  ),
  nativeColumn(
    "originCountry",
    text("Ursprungsland", "Country of origin"),
    master,
    "text",
    "DE",
    { fieldId: "erp.article.originCountry", ...filtered },
  ),
  nativeColumn(
    "customsCode",
    text("Zolltarifnummer", "Customs classification code"),
    master,
    "text",
    "90262020",
    { fieldId: "erp.article.customsCode", ...filtered },
  ),
  nativeColumn(
    "releaseDate",
    text("Erscheinungsdatum", "Release date"),
    master,
    "date",
    "2026-01-15",
    { fieldId: "erp.article.releaseDate", ...filtered },
  ),
  nativeColumn(
    "discontinueDate",
    text("Auslaufdatum", "Discontinuation date"),
    master,
    "date",
    "2026-12-31",
    { fieldId: "erp.article.discontinueDate", ...filtered },
  ),
  nativeColumn(
    "attributeQuality",
    text("Merkmalsqualität", "Attribute quality"),
    master,
    "status",
    "complete",
    filtered,
  ),
  nativeColumn(
    "bundleStatus",
    text("Stücklistenstatus", "Bill of materials status"),
    bundles,
    "status",
    "active",
    filtered,
  ),
  nativeColumn(
    "bundleComponentCount",
    text("Komponentenanzahl", "Component count"),
    bundles,
    "integer",
    4,
  ),
  nativeColumn(
    "bundleAvailable",
    text("Berechneter Setbestand", "Calculated bundle stock"),
    bundles,
    "calculated",
    48,
  ),
  nativeColumn(
    "bundleMissingComponents",
    text("Fehlende Komponenten", "Missing components"),
    bundles,
    "integer",
    0,
    filtered,
  ),
  nativeColumn(
    "bundleCost",
    text("Komponentenkosten", "Component costs"),
    bundles,
    "currency",
    null,
    {
      status: "deprecated",
      sortable: false,
      description: text(
        "Der bestehende Listenvertrag liefert keinen Betrag.",
        "The existing list contract returns no amount.",
      ),
    },
  ),
  nativeColumn(
    "hasShortDescription",
    text("Kurzbeschreibung vorhanden", "Has short description"),
    content,
    "boolean",
    true,
    { defaultWidth: 185, ...filtered },
  ),
  nativeColumn(
    "hasLongDescription",
    text("Langbeschreibung vorhanden", "Has long description"),
    content,
    "boolean",
    true,
    { defaultWidth: 185, ...filtered },
  ),
  nativeColumn(
    "missingTranslations",
    text("Fehlende Übersetzungen", "Missing translations"),
    content,
    "boolean",
    false,
    { defaultWidth: 185, ...filtered },
  ),
  nativeColumn(
    "missingSeo",
    text("Fehlende SEO-Daten", "Missing SEO data"),
    content,
    "boolean",
    false,
    { defaultWidth: 185, ...filtered },
  ),
  nativeColumn(
    "customsSystem",
    text("Zollsystem", "Customs system"),
    master,
    "text",
    "HS",
    { fieldId: "erp.article.customsSystem", sortable: false },
  ),
  nativeColumn(
    "releasedAt",
    text("Freigegeben am", "Released at"),
    audit,
    "dateTime",
    "2026-01-15T10:00:00Z",
    { sortable: false },
  ),
  nativeColumn(
    "successor",
    text("Nachfolgeartikel", "Successor item"),
    master,
    "reference",
    "ORB-2042 · Drucksensor II",
    { fieldId: "erp.article.successorArticleId", sortable: false },
  ),
  nativeColumn(
    "imageCount",
    text("Anzahl Bilder", "Image count"),
    media,
    "integer",
    3,
    { sortable: false },
  ),
  nativeColumn("netWeightGrams", text("Nettogewicht (g)", "Net weight (g)"), logistics, "integer", 120, { sortable: false }),
  nativeColumn("shippingWeightGrams", text("Versandgewicht (g)", "Shipping weight (g)"), logistics, "integer", 180, { sortable: false }),
  nativeColumn("lengthMm", text("Länge (mm)", "Length (mm)"), logistics, "integer", 460, { sortable: false }),
  nativeColumn("widthMm", text("Breite (mm)", "Width (mm)"), logistics, "integer", 322, { sortable: false }),
  nativeColumn("heightMm", text("Höhe (mm)", "Height (mm)"), logistics, "integer", 245, { sortable: false }),
  nativeColumn("volumeMm3", text("Volumen (mm³)", "Volume (mm³)"), logistics, "integer", 36289400, { sortable: false }),
  nativeColumn(
    "documentCount",
    text("Anzahl Dokumente", "Document count"),
    media,
    "integer",
    2,
    { sortable: false },
  ),
  nativeColumn(
    "hasExpiredDocuments",
    text("Abgelaufene Dokumente", "Expired documents"),
    media,
    "boolean",
    false,
    { sortable: false, ...filtered },
  ),
  nativeColumn(
    "missingAlt",
    text("Fehlende Alt-Texte", "Missing alt text"),
    media,
    "boolean",
    false,
    { sortable: false, ...filtered },
  ),
  nativeColumn(
    "hasUnreleasedDocuments",
    text("Nicht freigegebene Dokumente", "Unreleased documents"),
    media,
    "boolean",
    false,
    { sortable: false, ...filtered },
  ),
  priceColumn("saleNet", text("Standard-VK netto", "Standard sales net"), salesPriceRead),
  priceColumn("saleGross", text("Standard-VK brutto", "Standard sales gross"), salesPriceRead),
  priceColumn("retailNet", text("UVP netto", "Retail reference net"), salesPriceRead),
  priceColumn("floorNet", text("Mindest-VK netto", "Minimum sales net"), salesPriceRead),
  priceColumn("priceStatus", text("Preisstatus", "Price status"), salesPriceRead, "status", "Resolved"),
  priceColumn("priceSource", text("Währung / Preisquelle", "Currency / price source"), salesPriceRead, "text", "EUR · Standard"),
  nativeColumn("channelPrice", text("Kanalpreis", "Channel price"), commercial, "text", "89.00 EUR", {
    permission: salesPriceRead, sortable: false, defaultVisible: true,
  }),
  priceColumn("selectedListNet", text("Gewählte VK-Liste netto", "Selected Sales list net"), salesPriceRead),
  priceColumn("purchasePreferredNet", text("Bevorzugter EK netto", "Preferred purchase net"), purchasePriceRead),
  priceColumn("purchaseLastNet", text("Letzter EK netto", "Last purchase net"), purchasePriceRead),
  priceColumn("purchaseAverageNet", text("Durchschnitts-EK netto", "Average purchase net"), purchasePriceRead),
  priceColumn("calculationCostNet", text("Kalkulations-EK netto", "Calculation cost net"), calculationRead),
  priceColumn("grossProfitNet", text("Rohertrag netto", "Gross profit net"), calculationRead),
  priceColumn("marginPercent", text("Marge", "Margin"), calculationRead, "percent", "0.24"),
  priceColumn("contributionNet", text("Deckungsbeitrag netto", "Contribution net"), calculationRead),
];

const articleFilters = [
  filter("priceOn", text("Preisstichtag", "Price effective on"), "pricing", "date", {
    operators: ["equals"],
    standardVisible: false,
  }),
  filter("priceCurrency", text("Preiswährung", "Price currency"), "pricing", "enum", {
    values: salesPriceCurrency.options,
    operators: ["equals"],
    standardVisible: false,
  }),
  filter("priceTaxBasisPoints", text("Steuersatz (Basispunkte)", "Tax rate (basis points)"), "pricing", "number", {
    permission: salesPriceRead,
    operators: ["equals"],
    standardVisible: false,
  }),
  filter("priceListId", text("Preisliste", "Price list"), "pricing", "reference", {
    permission: salesPriceRead,
    dataSource: "sales.priceLists",
    operators: ["equals"],
    standardVisible: false,
  }),
  filter("q", text("Artikelsuche", "Search items"), "search", "text"),
  filter("location", text("Lagerort", "Location"), "location", "text", {
    operators: ["equals"],
    dataSource: "inventory.locations",
    maxLength: 160,
  }),
  filter("category", text("Kategorie", "Category"), "category", "category", {
    dataSource: "inventory.categories",
    protected: true,
  }),
  filter(
    "descendants",
    text("Unterkategorien einschließen", "Include subcategories"),
    "category",
    "boolean",
    { protected: true },
  ),
  filter(
    "manufacturerId",
    text("Hersteller", "Manufacturer"),
    "identity",
    "reference",
    { dataSource: "inventory.manufacturers" },
  ),
  filter("brandId", text("Marke", "Brand"), "identity", "reference", {
    dataSource: "inventory.brands",
  }),
  filter(
    "mpn",
    text("Herstellerartikelnummer", "Manufacturer part number"),
    "identity",
    "text",
    {
      operators: ["equals"],
      maxLength: 160,
      valueFormat: "manufacturerPartNumber",
    },
  ),
  filter(
    "itemGroupId",
    text("Warengruppe", "Item group"),
    "taxonomy",
    "reference",
    { dataSource: "inventory.itemGroups" },
  ),
  filter("tagIds", text("Tags", "Tags"), "taxonomy", "references", {
    dataSource: "inventory.articleTags",
  }),
  filter(
    "withoutItemGroup",
    text("Ohne Warengruppe", "Without item group"),
    "taxonomy",
    "boolean",
  ),
  filter(
    "withoutTags",
    text("Ohne Tags", "Without tags"),
    "taxonomy",
    "boolean",
  ),
  filter(
    "attributeFilters",
    text("Kategorieabhängige Merkmale", "Category-dependent attributes"),
    "attributes",
    "native",
    {
      operators: [],
      nativeOnly: true,
      dataSource: "inventory.categoryAttributes",
    },
  ),
  filter("articleType", text("Artikeltyp", "Item type"), "master", "enum", {
    values: ["stock", "packaging", "service", "bundle"],
  }),
  filter("lifecycle", text("Artikelstatus", "Item status"), "master", "enum", {
    values: ["draft", "active", "discontinued", "inactive", "archived"],
  }),
  filter(
    "condition",
    text("Artikelzustand", "Item condition"),
    "master",
    "enum",
    { values: ["unknown", "new", "used", "b-stock", "refurbished", "display"] },
  ),
  filter(
    "salesEnabled",
    text("Verkauf aktiv", "Sales enabled"),
    "master",
    "boolean",
  ),
  filter(
    "purchasingEnabled",
    text("Einkauf aktiv", "Purchasing enabled"),
    "master",
    "boolean",
  ),
  filter(
    "stockMode",
    text("Bestandsführung", "Inventory tracking"),
    "master",
    "enum",
    { values: ["tracked", "none"] },
  ),
  filter(
    "taxClassId",
    text("Steuerklasse", "Tax class"),
    "master",
    "reference",
    { dataSource: "inventory.taxClasses" },
  ),
  filter(
    "originCountry",
    text("Ursprungsland", "Country of origin"),
    "master",
    "text",
    { operators: ["equals"], valueFormat: "country" },
  ),
  filter(
    "customsCode",
    text("Zolltarifnummer", "Customs classification code"),
    "master",
    "text",
    { operators: ["equals"], valueFormat: "customs" },
  ),
  filter(
    "releaseDate",
    text("Erscheinungsdatum", "Release date"),
    "master",
    "date",
  ),
  filter(
    "discontinueDate",
    text("Auslaufdatum", "Discontinuation date"),
    "master",
    "date",
  ),
  filter(
    "quality",
    text("Merkmalsqualität", "Attribute quality"),
    "master",
    "enum",
    { values: ["complete", "incomplete", "conflict"] },
  ),
  filter(
    "bundleStatus",
    text("Stücklistenstatus", "Bill of materials status"),
    "bundle",
    "enum",
    { values: ["active", "draft", "missing", "expired"] },
  ),
  filter(
    "bundleMissingComponents",
    text("Fehlende Komponenten", "Missing components"),
    "bundle",
    "boolean",
  ),
  filter(
    "contentLocale",
    text("Inhaltssprache", "Content language"),
    "content",
    "text",
    {
      operators: ["equals"],
      valueFormat: "language",
      dataSource: "inventory.contentLanguages",
    },
  ),
  filter(
    "hasShortDescription",
    text("Kurzbeschreibung vorhanden", "Has short description"),
    "content",
    "boolean",
  ),
  filter(
    "hasLongDescription",
    text("Langbeschreibung vorhanden", "Has long description"),
    "content",
    "boolean",
  ),
  filter(
    "missingTranslations",
    text("Fehlende Übersetzungen", "Missing translations"),
    "content",
    "boolean",
  ),
  filter(
    "missingSeo",
    text("Fehlende SEO-Daten", "Missing SEO data"),
    "content",
    "boolean",
  ),
  filter(
    "hasImages",
    text("Bilder vorhanden", "Has images"),
    "media",
    "boolean",
  ),
  filter(
    "hasMainImage",
    text("Hauptbild vorhanden", "Has main image"),
    "media",
    "boolean",
  ),
  filter(
    "hasExpiredDocuments",
    text("Abgelaufene Dokumente", "Expired documents"),
    "media",
    "boolean",
  ),
  filter(
    "missingAlt",
    text("Fehlende Alt-Texte", "Missing alt text"),
    "media",
    "boolean",
  ),
  filter(
    "hasUnreleasedDocuments",
    text("Nicht freigegebene Dokumente", "Unreleased documents"),
    "media",
    "boolean",
  ),
  filter(
    "mediaDocumentType",
    text("Dokumenttyp", "Document type"),
    "media",
    "enum",
    {
      values: [
        "datasheet",
        "manual",
        "installation",
        "safety_datasheet",
        "certificate",
        "conformity",
        "warranty",
        "maintenance",
        "catalog",
        "spare_parts",
        "other_document",
      ],
    },
  ),
  filter(
    "mediaDocumentMissing",
    text("Dokument vorhanden", "Document availability"),
    "media",
    "boolean",
  ),
];

export const articleListTable = registeredView(
  {
    id: "inventory.article.list",
    viewKey: "inventory.article.list",
    module: "inventory",
    entity: "article",
    label: text("Artikelübersicht", "Article list"),
    adapterId: "inventory.articles.page",
    permission: "inventory.read",
    writePermission: "inventory.write",
    legacyPreferenceId: "inventory.articles",
    rowSelection: "single",
    actions: [
      {
        id: "open",
        label: text("Artikel öffnen", "Open item"),
        placement: "row",
        protected: true,
      },
      {
        id: "create",
        label: text("Artikel anlegen", "Create item"),
        placement: "table",
        permission: "inventory.write",
        protected: true,
      },
      {
        id: "assignCategory",
        label: text("Kategorie zuordnen", "Assign category"),
        placement: "selection",
        permission: "inventory.write",
        protected: true,
      },
    ],
    pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    features: tableFeatures,
    filters: articleFilters,
    filterRules: [
      { id: "mediaDocumentMissing", requires: "mediaDocumentType" },
      { id: "bundleMissingComponents", requires: "location" },
      { id: "withoutItemGroup", ifValue: true, excludes: "itemGroupId" },
      { id: "withoutTags", ifValue: true, excludes: "tagIds" },
    ],
  },
  articleColumns,
  "sku",
);

export const partnerListTable = registeredView(
  {
    id: "crm.partner.list",
    viewKey: "crm.partner.list",
    module: "crm",
    entity: "partner",
    label: text("Geschäftspartnerübersicht", "Business partner list"),
    adapterId: "crm.partners.page",
    permission: "crm.read",
    writePermission: "crm.write",
    legacyPreferenceId: "crm.partner_master",
    rowSelection: "single",
    actions: [
      {
        id: "open",
        label: text("Partner öffnen", "Open partner"),
        placement: "row",
        protected: true,
      },
      {
        id: "create",
        label: text("Partner anlegen", "Create partner"),
        placement: "table",
        permission: "crm.write",
        protected: true,
      },
    ],
    pagination: { mode: "server", pageSize: 30, maxPageSize: 100 },
    features: tableFeatures,
    filters: [
      filter("q", text("Partnersuche", "Search partners"), "search", "text", {
        maxLength: 160,
      }),
      filter(
        "role",
        text("Partnerrolle", "Partner role"),
        "directory",
        "enum",
        { values: ["customer", "supplier", "multiple"] },
      ),
      filter(
        "status",
        text("Partnerstatus", "Partner status"),
        "directory",
        "enum",
        { values: ["active", "blocked"] },
      ),
    ],
  },
  [
    nativeColumn(
      "name",
      text("Name", "Name"),
      identity,
      "text",
      "Nordlicht Technik GmbH",
      { defaultVisible: true, protected: true, defaultWidth: 260, ...filtered },
    ),
    nativeColumn(
      "kind",
      text("Typ", "Type"),
      classification,
      "status",
      "company",
      { defaultVisible: true, defaultWidth: 135 },
    ),
    nativeColumn(
      "roles",
      text("Rollen", "Roles"),
      classification,
      "tags",
      ["Kunde", "Lieferant"],
      { defaultVisible: true, defaultWidth: 135, ...filtered },
    ),
    nativeColumn(
      "blockedAt",
      text("Status", "Status"),
      classification,
      "status",
      "active",
      { defaultVisible: true, defaultWidth: 135, ...filtered },
    ),
    nativeColumn(
      "updatedAt",
      text("Geändert am", "Updated at"),
      audit,
      "dateTime",
      "2026-02-20T14:15:00Z",
      { defaultVisible: true, defaultWidth: 135 },
    ),
  ],
  "name",
);

const warehouseTable = (key: string, label: StudioText, columns: ReturnType<typeof nativeColumn>[]) =>
  registeredView(
    {
      id: `inventory.warehouses.${key}`,
      viewKey: `inventory.warehouses.${key}`,
      module: "inventory",
      entity: key,
      label,
      adapterId: `inventory.warehouses.${key}`,
      permission: "inventory.read",
      writePermission: "inventory.write",
      rowSelection: "none",
      actions: [],
      pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
      features: tableFeatures,
      filters: [],
    },
    columns.map((entry) => ({ ...entry, defaultVisible: true, sortable: false })),
  );

const warehouseCode = () =>
  nativeColumn("code", text("Nummer", "Code"), identity, "text", "WH-01", { protected: true });
const warehouseName = () =>
  nativeColumn("name", text("Name", "Name"), identity, "text", "Central");
const warehouseStatus = () =>
  nativeColumn("active", text("Aktiv", "Active"), stock, "boolean", true);

const shippingTable = (key: string, label: StudioText, columns: ReturnType<typeof nativeColumn>[],
  settingsOnly = false) => registeredView({
  id: `logistics.shipping.${key}`,
  viewKey: `logistics.shipping.${key}`,
  module: "logistics",
  entity: key,
  label,
  adapterId: `logistics.shipping.${key}`,
  permission: settingsOnly ? "logistics.settings" : "logistics.read",
  writePermission: "logistics.settings",
  rowSelection: "none",
  actions: [],
  pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
  features: tableFeatures,
  filters: [],
}, columns.map((entry) => ({ ...entry, defaultVisible: true, sortable: false })));

const shippingIdentity = () => [
  nativeColumn("code", text("Kennung", "Code"), identity, "text", "STANDARD", { protected: true }),
  nativeColumn("name", text("Name", "Name"), identity, "text", "Standard"),
];
export const shippingSettingsTables = {
  prices: shippingTable("profiles", text("Versandkostenprofile", "Shipping cost profiles"), [
    ...shippingIdentity(),
    nativeColumn("purpose", text("Kostenart", "Cost category"), classification, "text", "Customer shipping"),
    nativeColumn("basis", text("Preisbasis", "Price basis"), classification, "text", "Net"),
  ], true),
  methods: shippingTable("methods", text("Versandarten", "Shipping methods"), [
    ...shippingIdentity(), nativeColumn("detail", text("Versandart", "Method"), classification, "text", "Standard"),
  ]),
  carriers: shippingTable("carriers", text("Versanddienstleister", "Carriers"), shippingIdentity()),
  accounts: shippingTable("accounts", text("Versandkonten", "Carrier accounts"), [
    ...shippingIdentity(), nativeColumn("detail", text("Abwicklung", "Operation"), classification, "text", "Manual"),
  ]),
  senders: shippingTable("senders", text("Absenderprofile", "Sender profiles"), [
    ...shippingIdentity(), nativeColumn("detail", text("Ort", "City"), classification, "text", "Berlin"),
  ]),
};
export const warehousesTable = warehouseTable("warehouse", text("Lager", "Warehouses"), [
  warehouseCode(),
  warehouseName(),
  nativeColumn("type", text("Typ", "Type"), classification, "text", "Standard"),
  warehouseStatus(),
]);
export const warehouseLocationsTable = warehouseTable("location", text("Lagerplätze", "Locations"), [
  warehouseCode(),
  warehouseName(),
  nativeColumn("zone", text("Zone", "Zone"), classification, "text", "Receiving"),
  nativeColumn("barcode", text("Barcode", "Barcode"), identity, "text", "WH-0001"),
  nativeColumn("occupiedPositions", text("Belegte Positionen", "Occupied positions"), stock, "integer", 3),
  warehouseStatus(),
]);

export const articleStockTable = registeredView(
  {
    id: "inventory.article.stock",
    viewKey: "inventory.article.stock",
    module: "inventory",
    entity: "article_stock_position",
    label: text("Lagerpositionen", "Stock positions"),
    adapterId: "inventory.article.positions",
    permission: "inventory.read",
    writePermission: "inventory.write",
    rowSelection: "none",
    actions: [],
    pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
    features: tableFeatures,
    filters: [],
  },
  [
    nativeColumn(
      "location",
      text("Lagerort", "Location"),
      stock,
      "text",
      "Hauptlager",
      {
        defaultVisible: true,
        protected: true,
        sortable: false,
        defaultWidth: 200,
      },
    ),
    nativeColumn("onHand", text("Bestand", "On hand"), stock, "quantity", 240, {
      defaultVisible: true,
      sortable: false,
      defaultWidth: 140,
    }),
    nativeColumn(
      "reserved",
      text("Reserviert", "Reserved"),
      stock,
      "quantity",
      18,
      { defaultVisible: true, sortable: false, defaultWidth: 140 },
    ),
    nativeColumn(
      "available",
      text("Verfügbar", "Available"),
      stock,
      "quantity",
      222,
      { defaultVisible: true, sortable: false, defaultWidth: 140 },
    ),
    nativeColumn("physicalOnHand", text("Physischer Bestand", "Physical stock"), stock, "quantity", 250, { sortable: false, defaultWidth: 140 }),
    nativeColumn("inspectionOnHand", text("Prüfbestand", "Inspection stock"), stock, "quantity", 10, { sortable: false, defaultWidth: 140 }),
    nativeColumn("blocked", text("Gesperrt", "Blocked"), stock, "quantity", 4, { sortable: false, defaultWidth: 120 }),
    nativeColumn("publishable", text("Veröffentlichbar (lokal)", "Publishable (local)"), stock, "quantity", 218, { sortable: false, defaultWidth: 170 }),
    nativeColumn("expiredOnHand", text("Abgelaufen", "Expired stock"), stock, "quantity", 2, { sortable: false, defaultWidth: 135 }),
  ],
);

const partnerChildTable = (
  kind: "addresses" | "contacts",
  label: StudioText,
  columns: readonly NativeColumn[],
) => {
  const id = `crm.partner.${kind}`;
  return registeredView(
    {
      id,
      viewKey: id,
      module: "crm",
      entity: "partner",
      label,
      adapterId: `${id}.detail`,
      permission: "crm.read",
      writePermission: "crm.write",
      rowSelection: "none",
      actions: [
        { id: "edit", label: text("Bearbeiten", "Edit"), placement: "row", permission: "crm.write", protected: true },
        { id: "remove", label: text("Entfernen", "Remove"), placement: "row", permission: "crm.write", protected: true },
      ],
      pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
      features: { ...tableFeatures, pinning: false },
      filters: [],
    },
    columns.map((entry) => ({ ...entry, sortable: false })),
  );
};

export const partnerAddressesTable = partnerChildTable(
  "addresses",
  text("Geschäftspartner · Adressen", "Business partners · Addresses"),
  [
    nativeColumn("summary", text("Adresse", "Address"), identity, "text", "Gartenweg 4 · 10115 Berlin", { defaultWidth: 320, defaultVisible: true, protected: true }),
    nativeColumn("kind", text("Verwendung", "Purpose"), identity, "status", "Billing"),
    nativeColumn("label", text("Bezeichnung", "Label"), identity, "text", "Head office"),
    nativeColumn("street", text("Straße", "Street"), identity, "text", "Gartenweg"),
    nativeColumn("houseNumber", text("Hausnummer", "House number"), identity, "text", "4"),
    nativeColumn("extra", text("Adresszusatz", "Address line"), identity, "text", "Building A"),
    nativeColumn("city", text("Ort", "City"), identity, "text", "Berlin", { defaultVisible: true }),
    nativeColumn("postalCode", text("Postleitzahl", "Postcode"), identity, "text", "10115"),
    nativeColumn("region", text("Region", "Region"), identity, "text", "Berlin"),
    nativeColumn("countryCode", text("Ländercode", "Country code"), identity, "text", "DE"),
    nativeColumn("isDefault", text("Standard", "Default"), identity, "boolean", true, { defaultVisible: true }),
  ],
);

export const partnerContactsTable = partnerChildTable(
  "contacts",
  text("Geschäftspartner · Ansprechpartner", "Business partners · Contacts"),
  [
    nativeColumn("summary", text("Ansprechpartner", "Contact"), identity, "text", "Sofia Weber", { defaultWidth: 230, defaultVisible: true, protected: true }),
    nativeColumn("kind", text("Funktion", "Function"), identity, "status", "Support"),
    nativeColumn("name", text("Anzeigename", "Display name"), identity, "text", "Sofia Weber"),
    nativeColumn("salutation", text("Anrede", "Salutation"), identity, "text", "Ms."),
    nativeColumn("title", text("Titel", "Title"), identity, "text", ""),
    nativeColumn("firstName", text("Vorname", "First name"), identity, "text", "Sofia"),
    nativeColumn("lastName", text("Nachname", "Last name"), identity, "text", "Weber"),
    nativeColumn("department", text("Abteilung", "Department"), identity, "text", "Service"),
    nativeColumn("jobTitle", text("Position", "Job title"), identity, "text", "Coordinator"),
    nativeColumn("email", text("E-Mail", "Email"), identity, "text", "contact@example.invalid", { defaultVisible: true }),
    nativeColumn("phone", text("Telefon", "Phone"), identity, "text", "+49 30 555 0100"),
    nativeColumn("mobile", text("Mobil", "Mobile"), identity, "text", "+49 151 555 0100"),
    nativeColumn("preferredChannel", text("Bevorzugter Kontaktweg", "Preferred contact channel"), identity, "status", "Email"),
    nativeColumn("preferred", text("Bevorzugt", "Preferred"), identity, "boolean", true),
  ],
);

export const partnerChildStudioTables = [partnerAddressesTable, partnerContactsTable] as const;

export const seoKeywordTable = registeredView(
  {
    id: "seo.keyword.list",
    viewKey: "seo.keyword.list",
    module: "seo",
    entity: "keyword",
    label: text("Keyword-Verwaltung", "Keyword management"),
    adapterId: "seo.keywords.page",
    permission: "seo.read",
    writePermission: "seo.manage",
    rowSelection: "multiple",
    actions: [
      { id: "open", label: text("Keyword öffnen", "Open keyword"), placement: "row", protected: true },
      { id: "create", label: text("Keyword anlegen", "Create keyword"), placement: "table", permission: "seo.manage", protected: true },
    ],
    pagination: { mode: "server", pageSize: 30, maxPageSize: 100 },
    features: tableFeatures,
    filters: [
      filter("query", text("Keyword", "Keyword"), "search", "text"),
      filter("stage", text("Phase", "Stage"), "search", "enum", {
        values: ["discovered", "selected", "tracked"],
      }),
      filter("favorite", text("Favoriten", "Favorites"), "search", "boolean"),
    ],
  },
  [
    nativeColumn("keyword", text("Keyword", "Keyword"), identity, "text", "Family calendar", { defaultWidth: 250, defaultVisible: true, protected: true }),
    nativeColumn("country", text("Land", "Country"), identity, "text", "DE", { defaultVisible: true }),
    nativeColumn("language", text("Sprache", "Language"), identity, "text", "de", { defaultVisible: true }),
    nativeColumn("market", text("Zielmarkt", "Target market"), identity, "text", "DACH"),
    nativeColumn("stage", text("Phase", "Stage"), classification, "status", "Selected", { defaultVisible: true }),
    nativeColumn("status", text("Status", "Status"), classification, "status", "Active"),
    nativeColumn("intent", text("Suchintention", "Search intent"), classification, "status", "Informational"),
    nativeColumn("businessRelevance", text("Geschäftliche Relevanz", "Business relevance"), classification, "quantity", 5),
    nativeColumn("priority", text("Priorität", "Priority"), classification, "quantity", 4),
    nativeColumn("targetPosition", text("Zielposition", "Target position"), classification, "quantity", 3),
    nativeColumn("searchVolume", text("Suchvolumen", "Search volume"), commercial, "quantity", 900, { defaultVisible: true }),
    nativeColumn("cpcUsd", text("CPC (USD)", "CPC (USD)"), commercial, "quantity", 0.6),
    nativeColumn("adsCompetition", text("Anzeigenwettbewerb", "Ads competition"), commercial, "quantity", 0.3),
    nativeColumn("organicDifficulty", text("Organische Schwierigkeit", "Organic difficulty"), commercial, "quantity", 31),
    nativeColumn("opportunity", text("Potenzial", "Opportunity"), commercial, "quantity", 63, { defaultVisible: true }),
    nativeColumn("updatedAt", text("Geändert am", "Updated"), audit, "dateTime", "2026-12-01T10:00:00Z"),
  ],
  "keyword",
);

export const analyticsReportTable = registeredView(
  {
    id: "analytics.report",
    viewKey: "analytics.report",
    module: "analytics",
    entity: "report",
    label: text("Analytics · Auswertung", "Analytics · Report"),
    adapterId: "analytics.report",
    permission: "analytics.read",
    writePermission: "analytics.manage",
    rowSelection: "none",
    actions: [],
    pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
    features: tableFeatures,
    filters: [],
  },
  [
    nativeColumn(
      "label",
      text("Dimension", "Dimension"),
      identity,
      "text",
      "/features",
      { defaultWidth: 280, protected: true },
    ),
    nativeColumn(
      "pageviews",
      text("Seitenaufrufe", "Page views"),
      commercial,
      "quantity",
      120,
    ),
    nativeColumn(
      "sessions",
      text("Sitzungen", "Sessions"),
      commercial,
      "quantity",
      85,
    ),
    nativeColumn(
      "visitors",
      text("Besucher", "Visitors"),
      commercial,
      "quantity",
      72,
    ),
    nativeColumn(
      "events",
      text("Ereignisse", "Events"),
      commercial,
      "quantity",
      140,
    ),
    nativeColumn(
      "conversions",
      text("Conversions", "Conversions"),
      commercial,
      "quantity",
      4,
    ),
  ].map((entry) => ({ ...entry, defaultVisible: true, sortable: false })),
);

export const analyticsConversionsTable = registeredView(
  {
    id: "analytics.conversions",
    viewKey: "analytics.conversions",
    module: "analytics",
    entity: "conversions",
    label: text("Analytics · Conversions", "Analytics · Conversions"),
    adapterId: "analytics.conversions",
    permission: "analytics.read",
    writePermission: "analytics.manage",
    rowSelection: "none",
    actions: [],
    pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
    features: tableFeatures,
    filters: [],
  },
  [
    nativeColumn(
      "name",
      text("Ziel", "Goal"),
      identity,
      "text",
      "Registrierung",
      { defaultWidth: 240, protected: true },
    ),
    nativeColumn(
      "goalRevision",
      text("Definitionsversion", "Definition revision"),
      identity,
      "quantity",
      1,
      { protected: true },
    ),
    nativeColumn(
      "category",
      text("Kategorie", "Category"),
      classification,
      "text",
      "registration",
    ),
    nativeColumn(
      "conversions",
      text("Conversions", "Conversions"),
      commercial,
      "quantity",
      4,
    ),
    nativeColumn(
      "convertedSessions",
      text("Sitzungen mit Conversion", "Converted sessions"),
      commercial,
      "quantity",
      3,
    ),
    nativeColumn(
      "conversionRate",
      text("Conversion-Rate", "Conversion rate"),
      commercial,
      "quantity",
      0.2,
    ),
  ].map((entry) => ({ ...entry, defaultVisible: true, sortable: false })),
);
export const analyticsFunnelsTable = registeredView(
  {
    id: "analytics.funnels",
    viewKey: "analytics.funnels",
    module: "analytics",
    entity: "funnels",
    label: text("Analytics · Funnels", "Analytics · Funnels"),
    adapterId: "analytics.funnels",
    permission: "analytics.read",
    writePermission: "analytics.manage",
    rowSelection: "none",
    actions: [],
    pagination: { mode: "embedded", pageSize: 0, maxPageSize: 0 },
    features: tableFeatures,
    filters: [],
  },
  [
    nativeColumn(
      "name",
      text("Funnel", "Funnel"),
      identity,
      "text",
      "Registrierungsablauf",
      { defaultWidth: 240, protected: true },
    ),
    nativeColumn(
      "revision",
      text("Definitionsversion", "Definition revision"),
      identity,
      "quantity",
      1,
      { protected: true },
    ),
    nativeColumn(
      "entrants",
      text("Einstiege", "Entrants"),
      commercial,
      "quantity",
      12,
    ),
    nativeColumn(
      "completed",
      text("Abgeschlossen", "Completed"),
      commercial,
      "quantity",
      4,
    ),
    nativeColumn(
      "completionRate",
      text("Abschlussrate", "Completion rate"),
      commercial,
      "quantity",
      0.33,
    ),
    nativeColumn(
      "unknownIdentityConversions",
      text(
        "Conversions ohne Sitzungskennung",
        "Conversions without session identity",
      ),
      commercial,
      "quantity",
      2,
    ),
  ].map((entry) => ({ ...entry, defaultVisible: true, sortable: false })),
);

export const analyticsComparisonTable = registeredView(
 {id:"analytics.comparison",viewKey:"analytics.comparison",module:"analytics",entity:"comparison",label:text("Analytics · Tagesvergleich","Analytics · Daily comparison"),adapterId:"analytics.comparison",permission:"analytics.read",writePermission:"analytics.manage",rowSelection:"none",actions:[],pagination:{mode:"embedded",pageSize:0,maxPageSize:0},features:tableFeatures,filters:[]},
 [nativeColumn("date",text("Tag","Day"),identity,"text","2026-12-01",{defaultWidth:140,protected:true}),nativeColumn("comparable",text("Beobachteter Vergleichstag","Observed comparison day"),audit,"text","Ja",{protected:true}),nativeColumn("nativePageviews",text("Native Seitenaufrufe","Native pageviews"),commercial,"quantity",120),nativeColumn("matomoPageviews",text("Matomo-Seitenaufrufe","Matomo pageviews"),commercial,"quantity",125),nativeColumn("pageviewsDifference",text("Abweichung Seitenaufrufe","Pageview difference"),commercial,"quantity",-5),nativeColumn("pageviewsRelative",text("Relative Abweichung Seitenaufrufe","Relative pageview difference"),commercial,"quantity",-0.04),nativeColumn("nativeSessions",text("Native Sitzungen","Native sessions"),commercial,"quantity",80),nativeColumn("matomoSessions",text("Matomo-Sitzungen","Matomo sessions"),commercial,"quantity",82),nativeColumn("sessionsDifference",text("Abweichung Sitzungen","Session difference"),commercial,"quantity",-2)].map(entry=>({...entry,defaultVisible:true,sortable:false})),
);

export const analyticsImportsTable = registeredView(
 {id:"analytics.imports",viewKey:"analytics.imports",module:"analytics",entity:"imports",label:text("Analytics · Importläufe","Analytics · Import runs"),adapterId:"analytics.imports",permission:"analytics.read",writePermission:"analytics.manage",rowSelection:"none",actions:[],pagination:{mode:"embedded",pageSize:0,maxPageSize:0},features:tableFeatures,filters:[]},
 [nativeColumn("id",text("Importlauf","Import run"),identity,"text","import-123",{defaultWidth:180,protected:true}),nativeColumn("status",text("Status","Status"),audit,"text","queued",{protected:true}),nativeColumn("processedRows",text("Verarbeitete Zeilen","Processed rows"),commercial,"quantity",50),nativeColumn("totalRows",text("Quellzeilen","Source rows"),commercial,"quantity",100),nativeColumn("startDate",text("Startdatum","Start date"),audit,"text","2026-12-01"),nativeColumn("endDate",text("Enddatum","End date"),audit,"text","2026-12-07"),nativeColumn("updatedAt",text("Aktualisiert","Updated"),audit,"dateTime","2026-12-08T10:00:00Z")].map(entry=>({...entry,defaultVisible:true,sortable:false})),
);
export const analyticsHistoryTable = registeredView(
 {id:"analytics.history",viewKey:"analytics.history",module:"analytics",entity:"history",label:text("Analytics · Importierte Historie","Analytics · Imported history"),adapterId:"analytics.history",permission:"analytics.read",writePermission:"analytics.manage",rowSelection:"none",actions:[],pagination:{mode:"embedded",pageSize:0,maxPageSize:0},features:tableFeatures,filters:[]},
 [nativeColumn("date",text("Tag","Day"),identity,"text","2026-12-01",{defaultWidth:140,protected:true}),nativeColumn("label",text("Dimension","Dimension"),identity,"text","/features",{defaultWidth:240,protected:true}),nativeColumn("reportMethod",text("Matomo-Bericht","Matomo report"),classification,"text","VisitsSummary.get",{protected:true}),nativeColumn("pageviews",text("Seitenaufrufe","Pageviews"),commercial,"quantity",120),nativeColumn("sessions",text("Sitzungen","Sessions"),commercial,"quantity",80),nativeColumn("conversions",text("Conversions","Conversions"),commercial,"quantity",4),nativeColumn("metricDefinition",text("Quellendefinition","Source definition"),audit,"text","matomo-import-v1",{protected:true}),nativeColumn("correctionVersion",text("Korrekturversion","Correction version"),audit,"quantity",1)].map(entry=>({...entry,defaultVisible:true,sortable:false})),
);

const commerceName = nativeColumn("name", text("Name", "Name"), identity, "text", "Example Store", {
  protected: true, defaultVisible: true, sortable: false,
});
const commerceStatus = nativeColumn("status", text("Status", "Status"), classification, "text", "active", {
  defaultVisible: true, sortable: false,
});
const commerceFilter = filter("status", text("Status", "Status"), "directory", "enum", {
  values: ["active", "inactive", "archived"],
});
export const commerceStudioTables = {
  installations: registeredView({
    id: "commerce.installations", viewKey: "commerce.installations.list", module: "commerce", entity: "installations",
    label: text("Connector-Installationen", "Connector installations"), adapterId: "commerce.installations",
    permission: "commerce.read", writePermission: "commerce.manage", rowSelection: "single", actions: [],
    pagination: { mode: "server", pageSize: 20, maxPageSize: 100 }, features: tableFeatures, filters: [commerceFilter],
  }, [commerceName, commerceStatus,
    nativeColumn("connectorType", text("Connector-Typ", "Connector type"), classification, "text", "demo", { defaultVisible: true, sortable: false }),
    nativeColumn("lastSeenAt", text("Letzte Verbindung", "Last connection"), audit, "dateTime", "2026-12-01T10:00:00Z", { defaultVisible: true, sortable: false }),
  ]),
  accounts: registeredView({
    id: "commerce.accounts", viewKey: "commerce.accounts.list", module: "commerce", entity: "accounts",
    label: text("Plattformkonten", "Platform accounts"), adapterId: "commerce.accounts",
    permission: "commerce.read", writePermission: "commerce.manage", rowSelection: "single", actions: [],
    pagination: { mode: "server", pageSize: 20, maxPageSize: 100 }, features: tableFeatures, filters: [commerceFilter],
  }, [commerceName, commerceStatus,
    nativeColumn("platformType", text("Plattform", "Platform"), classification, "text", "demo", { defaultVisible: true, sortable: false }),
    nativeColumn("lastSuccessAt", text("Letzter Abgleich", "Last synchronization"), audit, "dateTime", "2026-12-01T10:00:00Z", { defaultVisible: true, sortable: false }),
  ]),
  channels: registeredView({
    id: "commerce.channels", viewKey: "commerce.channels.list", module: "commerce", entity: "channels",
    label: text("Verkaufskanäle", "Sales channels"), adapterId: "commerce.channels",
    permission: "commerce.read", writePermission: "commerce.manage", rowSelection: "single", actions: [],
    pagination: { mode: "server", pageSize: 20, maxPageSize: 100 }, features: tableFeatures, filters: [commerceFilter],
  }, [commerceName, commerceStatus,
    nativeColumn("kind", text("Kanaltyp", "Channel type"), classification, "text", "shop", { defaultVisible: true, sortable: false }),
    nativeColumn("locale", text("Sprache", "Language"), classification, "text", "de", { defaultVisible: true, sortable: false }),
    nativeColumn("currency", text("Währung", "Currency"), commercial, "text", "EUR", { defaultVisible: true, sortable: false }),
    nativeColumn("lastSuccessAt", text("Letzter Abgleich", "Last synchronization"), audit, "dateTime", "2026-12-01T10:00:00Z", { defaultVisible: true, sortable: false }),
    nativeColumn("syncError", text("Abgleichstatus", "Synchronization status"), audit, "text", "CURSOR_EXPIRED", { sortable: false }),
  ]),
} as const;

export const commerceOrderImportStudioTable = registeredView({
  id: "commerce.order-imports", viewKey: "commerce.order-imports.list", module: "commerce", entity: "orderImports",
  label: text("Bestellimporte", "Order imports"), adapterId: "commerce.order-imports",
  permission: "commerce.read", writePermission: "commerce.manage", rowSelection: "none", actions: [],
  pagination: { mode: "server", pageSize: 15, maxPageSize: 25 }, features: tableFeatures, filters: [],
}, [
  nativeColumn("externalOrderNumber", text("Externe Bestellnummer", "External order number"), identity, "text", "DEMO-001", { protected: true }),
  nativeColumn("channelName", text("Verkaufskanal", "Sales channel"), identity, "text", "Demo shop"),
  nativeColumn("status", text("Importstatus", "Import status"), classification, "text", "Draft created"),
  nativeColumn("sequence", text("Quellsequenz", "Source sequence"), audit, "text", "1"),
  nativeColumn("acceptedAt", text("Empfangen", "Received"), audit, "dateTime", "2026-12-01T10:00:00Z"),
].map((column) => ({ ...column, defaultVisible: true, sortable: false })));

export const commerceLifecycleStudioTable = registeredView({
  id: "commerce.order-lifecycle", viewKey: "commerce.order-lifecycle.list", module: "commerce", entity: "lifecycleReceipts",
  label: text("Bestellabwicklung", "Order follow-up"), adapterId: "commerce.order-lifecycle",
  permission: "commerce.read", writePermission: "commerce.manage", rowSelection: "none", actions: [],
  pagination: { mode: "server", pageSize: 25, maxPageSize: 100 }, features: tableFeatures,
  filters: [
    filter("kind", text("Vorgang", "Process"), "directory", "enum", {
      values: ["method", "payment", "fee", "refund", "cancellation", "return"],
    }),
    filter("status", text("Bearbeitungsstatus", "Processing status"), "directory", "enum", {
      values: ["accepted", "needs_review", "applied", "rejected", "superseded"],
    }),
  ],
}, [
  nativeColumn("externalRef", text("Externe Referenz", "External reference"), identity, "text", "DEMO-REF-001", { protected: true }),
  nativeColumn("externalOrderNumber", text("Bestellung", "Order"), identity, "text", "DEMO-001"),
  nativeColumn("status", text("Bearbeitungsstatus", "Processing status"), classification, "text", "Needs clarification"),
  nativeColumn("reportedStatus", text("Gemeldeter Status", "Reported status"), classification, "text", "Reported"),
  nativeColumn("nativeStatus", text("ERP-Status", "ERP status"), classification, "text", "Recorded"),
  nativeColumn("amount", text("Betrag", "Amount"), commercial, "text", "15.00 EUR"),
  nativeColumn("settlementRef", text("Abrechnungsreferenz", "Settlement reference"), commercial, "text", "DEMO-SETTLEMENT"),
  nativeColumn("sequence", text("Quellsequenz", "Source sequence"), audit, "text", "1"),
  nativeColumn("acceptedAt", text("Empfangen", "Received"), audit, "dateTime", "2026-12-01T10:00:00Z"),
].map(column => ({ ...column, defaultVisible: !["settlementRef", "sequence"].includes(column.id), sortable: false })));

export const commercePriceStudioTable = registeredView({
  id: "commerce.prices", viewKey: "commerce.prices.list", module: "commerce", entity: "channelPrices",
  label: text("Kanalpreise", "Channel prices"), adapterId: "commerce.prices",
  permission: "commerce.read", writePermission: "commerce.manage",
  rowSelection: "none", actions: [], pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
  features: tableFeatures, filters: [filter("state", text("Preisstatus", "Price status"), "directory", "enum", {
    values: ["missing", "released", "invalid"],
  })],
}, [
  nativeColumn("name", text("Artikel", "Article"), identity, "text", "Example article", { protected: true }),
  nativeColumn("channelName", text("Verkaufskanal", "Sales channel"), identity, "text", "Example shop"),
  nativeColumn("price", text("Freigegebener VK", "Released selling price"), commercial, "text", "89.00 EUR"),
  nativeColumn("state", text("Preisstatus", "Price status"), classification, "text", "released"),
  nativeColumn("source", text("Herkunft", "Source"), commercial, "text", "Price list"),
  nativeColumn("approvedAt", text("Freigegeben am", "Approved at"), audit, "dateTime", "2026-12-01T10:00:00Z"),
  nativeColumn("lastReportedAt", text("Letzte Preismeldung", "Last price report"), audit, "dateTime", "2026-12-01T10:05:00Z"),
].map((column) => ({ ...column, defaultVisible: !["approvedAt", "lastReportedAt"].includes(column.id), sortable: false })));

function commerceMappingTable(kind: "category" | "attribute", label: ReturnType<typeof text>) {
  const id = `commerce.${kind}-mappings` as const;
  return registeredView({
    id, viewKey: `${id}.list`, module: "commerce", entity: `${kind}Mappings`, label, adapterId: id,
    permission: "commerce.read", writePermission: "commerce.manage",
    rowSelection: "none", actions: [], pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    features: tableFeatures, filters: [filter("state", text("Mappingstatus", "Mapping status"), "directory", "enum", { values: ["valid", "missing", "invalid"] })],
  }, [
    nativeColumn("name", text("Name", "Name"), identity, "text", "Example", { protected: true }),
    nativeColumn("state", text("Mappingstatus", "Mapping status"), classification, "text", "valid"),
  ].map((column) => ({ ...column, defaultVisible: true, sortable: false })));
}
export const commerceMappingStudioTables = {
  category: commerceMappingTable("category", text("Kategorie-Mappings", "Category mappings")),
  attribute: commerceMappingTable("attribute", text("Attribut-Mappings", "Attribute mappings")),
} as const;

export const commerceCatalogStudioTables = {
  assignments: registeredView({
    id: "commerce.article-assignments", viewKey: "commerce.article-assignments.list", module: "commerce",
    entity: "articleAssignments", label: text("Artikel-Kanal-Zuordnungen", "Article-channel assignments"),
    adapterId: "commerce.article-assignments", permission: "commerce.read", writePermission: "commerce.manage",
    rowSelection: "none", actions: [], pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    features: tableFeatures, filters: [filter("status", text("Status", "Status"), "directory", "enum", { values: ["active", "inactive", "removed"] })],
  }, [
    nativeColumn("subjectName", text("Artikel oder Variantengruppe", "Article or variant group"), identity, "text", "Sample article", { protected: true }),
    nativeColumn("channelName", text("Verkaufskanal", "Sales channel"), classification, "text", "Example Store"),
    commerceStatus,
  ].map((column) => ({ ...column, defaultVisible: true, sortable: false }))),
  listings: registeredView({
    id: "commerce.listings", viewKey: "commerce.listings.list", module: "commerce",
    entity: "listings", label: text("Listings", "Listings"),
    adapterId: "commerce.listings", permission: "commerce.read", writePermission: "commerce.manage",
    rowSelection: "none", actions: [], pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    features: tableFeatures, filters: [commerceFilter],
  }, [
    nativeColumn("articleName", text("Artikel", "Article"), identity, "text", "Sample article", { protected: true }),
    nativeColumn("channelName", text("Verkaufskanal", "Sales channel"), classification, "text", "Example Store"),
    commerceStatus,
    nativeColumn("desiredState", text("Gewünscht", "Desired"), classification, "text", "unpublished"),
    nativeColumn("observedState", text("Zurückgemeldet", "Observed"), classification, "text", "unknown"),
    nativeColumn("externalSku", text("Externe SKU", "External SKU"), identity, "text", "STORE-123"),
    nativeColumn("lastSyncAt", text("Letzter Abgleich", "Last synchronization"), audit, "dateTime", "2026-12-27T14:30:00Z"),
    nativeColumn("errorCode", text("Fehlerstatus", "Error status"), audit, "text", "CONNECTOR_UNAVAILABLE"),
  ].map((column) => ({ ...column, defaultVisible: true, sortable: false }))),
} as const;

function commerceWorklist(
  key: string, label: StudioText, states: readonly string[], details: readonly NativeColumn[],
  options: { stock?: boolean; sources?: boolean } = {},
) {
  const id = `commerce.${key}`;
  const stockAccess = options.stock ? ["inventory.read"] : undefined;
  return registeredView({
    id, viewKey: `${id}.list`, module: "commerce", entity: key, label, adapterId: id,
    permission: "commerce.read", writePermission: "commerce.manage", rowSelection: "none", actions: [],
    pagination: { mode: "server", pageSize: 25, maxPageSize: 100 }, features: tableFeatures,
    filters: [
      filter("status", text("Status", "Status"), "directory", "enum", { values: states }),
      ...(options.sources ? [filter("source", text("Herkunft", "Source"), "directory", "enum", {
        values: ["import", "lifecycle"],
      })] : []),
    ],
  }, [
    nativeColumn("reference", text("Referenz", "Reference"), identity, "text", "DEMO-001", { protected: true }),
    nativeColumn("channelName", text("Verkaufskanal", "Sales channel"), identity, "text", "Example Store"),
    nativeColumn("status", text("Status", "Status"), classification, "text", states[0] ?? ""),
    ...details,
    nativeColumn("date", text("Zeitpunkt", "Timestamp"), audit, "dateTime", "2026-12-27T14:30:00Z"),
  ].map(column => ({ ...column, defaultVisible: true, requiresPermissions: stockAccess })));
}

const worklistReason = nativeColumn("reason", text("Grund", "Reason"), classification, "text", "MAPPING_REQUIRED", { sortable: false });
const worklistKind = nativeColumn("kind", text("Vorgang", "Process"), classification, "text", "return", { sortable: false });
const worklistQuantity = nativeColumn("quantity", text("Menge", "Quantity"), stock, "quantity", 5, { sortable: false });
const worklistRevision = nativeColumn("revision", text("Revision", "Revision"), audit, "quantity", 1, { sortable: false });

export const commerceWorklistStudioTables = {
  "stock-rules": commerceWorklist("stock-rules", text("Kanalbestandsregeln", "Channel stock rules"),
    ["channel_default", "article_override"], [worklistRevision], { stock: true }),
  "stock-allocations": commerceWorklist("stock-allocations", text("Bestandszuteilungen", "Stock allocations"),
    ["allocated", "pending_reconciliation", "settled"], [worklistQuantity, worklistRevision], { stock: true }),
  reservations: commerceWorklist("reservations", text("Externe Reservierungen", "External reservations"),
    ["native_bound", "awaiting_native_handoff", "reversed"], [
      nativeColumn("reason", text("Externe Position", "External line"), identity, "text", "LINE-001", { sortable: false }),
      worklistQuantity,
    ], { stock: true }),
  "stock-conflicts": commerceWorklist("stock-conflicts", text("Bestandskonflikte", "Stock conflicts"),
    ["pending_reconciliation", "count_conflict"], [worklistKind, worklistQuantity], { stock: true }),
  "sync-errors": commerceWorklist("sync-errors", text("Synchronisation und Fehler", "Synchronization and errors"),
    ["error", "synchronized"], [worklistReason,
      nativeColumn("nextRetryAt", text("Nächster Versuch", "Next retry"), audit, "dateTime", "2026-12-27T15:00:00Z", { sortable: false }),
    ]),
  "open-follow-up": commerceWorklist("open-follow-up", text("Offene Bestellabwicklung", "Open order follow-up"),
    ["accepted", "needs_review"], [worklistKind, worklistReason]),
  clarifications: commerceWorklist("clarifications", text("Klärfälle", "Clarifications"),
    ["needs_review"], [
      nativeColumn("source", text("Herkunft", "Source"), classification, "text", "import", { sortable: false }),
      worklistKind, worklistReason,
    ], { sources: true }),
} as const;

export const studioTableDefinitions = [
  articleListTable,
  partnerListTable,
  ...partnerChildStudioTables,
  customerListTable,
  salesOrderListTable,
  salesOfferListTable,
  salesOrderConfirmationTable,
  salesDeliveryListTable,
  salesBacklogTable,
  salesCockpitTable,
  salesInvoiceListTable,
  logisticsReturnListTable,
  dispatchListTable,
  ...supplierStudioTables,
  ...Object.values(commerceStudioTables),
  ...Object.values(commerceWorklistStudioTables),
  commerceOrderImportStudioTable,
  commerceLifecycleStudioTable,
  ...Object.values(commerceCatalogStudioTables),
  ...Object.values(commerceMappingStudioTables),
  commercePriceStudioTable,
  articleStockTable,
  warehousesTable,
  warehouseLocationsTable,
  ...Object.values(shippingSettingsTables),
  seoKeywordTable,
  analyticsReportTable,
  analyticsConversionsTable,
  analyticsFunnelsTable,
  analyticsComparisonTable,
  analyticsImportsTable,
  analyticsHistoryTable,
] as const;
export const studioTableRegistry: ReadonlyMap<string, StudioTableDefinition> =
  new Map(
    studioTableDefinitions.map((definition) => [definition.id, definition]),
  );
if (studioTableRegistry.size !== studioTableDefinitions.length)
  throw new Error("Duplicate Studio table identifier");

export function getStudioTableDefinition(
  id: string,
): StudioTableDefinition | undefined {
  return studioTableRegistry.get(id);
}
