import {
  studioSpans,
  type StudioComplexComponent,
  type StudioContainerNode,
  type StudioField,
  type StudioLayout,
  type StudioNode,
  type StudioText,
  type StudioView,
} from "./layout.ts";
import {
  studioTableDefaultOptions,
  studioTableDensities,
  studioTableDirections,
  type StudioTableColumn,
  type StudioTableDefinition,
  type StudioTableFilter,
  type StudioTableRenderer,
} from "./table.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const identity = text("Identität", "Identity");
const master = text("Stammdaten", "Master data");
const commercial = text("Kaufmännische Daten", "Commercial data");

export const supplierQuickStudioViewKey = "purchasing.supplier.quick";
export const supplierDetailStudioViewKey = "purchasing.supplier.detail";
const supplierViewKeys = [
  supplierQuickStudioViewKey,
  supplierDetailStudioViewKey,
];

type SupplierFieldSpec = Pick<
  StudioField,
  "label" | "category" | "control" | "dataType" | "sample"
> & {
  editable?: true;
};

const fieldSpecs = {
  name: {
    label: text("Geschäftspartner", "Business partner"),
    category: identity,
    control: "text",
    dataType: "string",
    sample: "Nordhafen Musterbedarf",
  },
  blocked: {
    label: text("Partnersperre", "Partner block"),
    category: identity,
    control: "checkbox",
    dataType: "boolean",
    sample: "false",
  },
  number: {
    label: text("Lieferantennummer", "Supplier number"),
    category: identity,
    control: "text",
    dataType: "string",
    sample: "SUP-01042",
  },
  sequenceNumber: {
    label: text("Laufende Nummer", "Sequence number"),
    category: identity,
    control: "number",
    dataType: "number",
    sample: "1042",
  },
  legacyNumber: {
    label: text("Altnummer", "Legacy number"),
    category: identity,
    control: "text",
    dataType: "string",
    sample: "ALT-042",
  },
  ownCustomerNumber: {
    label: text(
      "Eigene Kundennummer beim Lieferanten",
      "Your customer number with the supplier",
    ),
    category: master,
    control: "text",
    dataType: "string",
    sample: "000124",
    editable: true,
  },
  legalForm: {
    label: text("Rechtsform des Lieferanten", "Supplier legal form"),
    category: master,
    control: "text",
    dataType: "string",
    sample: "GmbH",
    editable: true,
  },
  website: {
    label: text("Website des Lieferanten", "Supplier website"),
    category: master,
    control: "text",
    dataType: "string",
    sample: "https://supplier.example",
    editable: true,
  },
  groupId: {
    label: text("Lieferantengruppe", "Supplier group"),
    category: master,
    control: "reference",
    dataType: "reference",
    sample: "Büromaterial",
    editable: true,
  },
  active: {
    label: text("Status", "Status"),
    category: master,
    control: "select",
    dataType: "enum",
    sample: "Active",
    editable: true,
  },
  defaultPurchaseCurrency: {
    label: text("Standard-Einkaufswährung", "Default purchase currency"),
    category: commercial,
    control: "select",
    dataType: "enum",
    sample: "EUR",
    editable: true,
  },
  defaultPaymentTermId: {
    label: text("Standard-Zahlungsziel", "Default payment term"),
    category: commercial,
    control: "reference",
    dataType: "reference",
    sample: "30 days",
    editable: true,
  },
  defaultPaymentMethodId: {
    label: text("Standard-Zahlungsart", "Default payment method"),
    category: commercial,
    control: "reference",
    dataType: "reference",
    sample: "Bank transfer",
    editable: true,
  },
  defaultLeadTimeDays: {
    label: text(
      "Standardlieferzeit (Kalendertage)",
      "Standard lead time (calendar days)",
    ),
    category: commercial,
    control: "number",
    dataType: "number",
    sample: "5",
    editable: true,
  },
} as const satisfies Record<string, SupplierFieldSpec>;

export type SupplierStudioFieldKey = keyof typeof fieldSpecs;
export const supplierStudioFieldIds = Object.keys(fieldSpecs).map(
  (key) => `purchasing.supplier.${key}`,
);
const fields: readonly StudioField[] = (
  Object.entries(fieldSpecs) as [SupplierStudioFieldKey, SupplierFieldSpec][]
).map(([key, { editable, ...spec }]) => ({
  ...spec,
  id: `purchasing.supplier.${key}`,
  module: "purchasing",
  entity: "supplier",
  binding: `profile.${key}`,
  defaultSpan: 6,
  allowedSpans: studioSpans,
  requiredIn: [],
  readOnlyIn: editable ? ["view"] : ["view", "edit"],
  modes: ["view", "edit"],
  readPermission: "purchasing.read",
  writePermission: editable ? "purchasing.write" : null,
  introducedIn: 7,
  status: "active",
}));

export const supplierStudioComponentIds = {
  overview: "purchasing.supplier.partner-overview",
  documents: "purchasing.supplier.order-document-options",
  sources: "purchasing.supplier.sources",
  conditions: "purchasing.supplier.order-conditions",
  dropshipping: "purchasing.supplier.dropshipping",
  priceLists: "purchasing.supplier.price-lists",
  stock: "purchasing.supplier.stock",
  feeds: "purchasing.supplier.feeds",
  import: "purchasing.supplier.import",
  history: "purchasing.supplier.history",
} as const;

type SupplierComponentKey = keyof typeof supplierStudioComponentIds;
const componentSpecs = {
  overview: {
    label: text("Geschäftspartnerübersicht", "Business partner summary"),
    permission: "purchasing.read",
    license: "module:crm",
    state: "none",
    category: "information",
    dataNeeds: ["partner"],
  },
  documents: {
    label: text("Bestellkontakte und Adressen", "Order contacts and addresses"),
    permission: "purchasing.supplier_document.read",
    license: "module:crm",
    state: "none",
    category: "information",
    dataNeeds: ["supplier.documentOptions"],
  },
  sources: {
    label: text("Bezugsquellen", "Sources"),
    permission: "purchasing.read",
    license: "module:inventory",
    state: "own",
    category: "table",
    dataNeeds: ["supplier.sources"],
  },
  conditions: {
    label: text("Bestellkonditionen", "Order conditions"),
    permission: "purchasing.order_minimum.manage",
    state: "own",
    category: "module",
    dataNeeds: [
      "supplier.minimum",
      "supplier.freight",
      "supplier.deliveryDays",
      "supplier.deliveryTerm",
      "supplier.agreement",
    ],
  },
  dropshipping: {
    label: text("Direktversand", "Dropshipping"),
    permission: "purchasing.read",
    state: "own",
    category: "module",
    dataNeeds: ["supplier.dropshipping"],
  },
  priceLists: {
    label: text("Preislisten", "Price lists"),
    permission: "purchasing.prices.read",
    license: "module:inventory",
    state: "own",
    category: "table",
    dataNeeds: ["supplier.priceLists"],
  },
  stock: {
    label: text("Fremdbestände", "Supplier stock"),
    permission: "purchasing.stock.read",
    state: "own",
    category: "table",
    dataNeeds: ["supplier.stock"],
  },
  feeds: {
    label: text("Datenfeeds", "Data feeds"),
    permission: "purchasing.stock.read",
    state: "own",
    category: "module",
    dataNeeds: ["supplier.feeds"],
  },
  import: {
    label: text("Importvorschau und Freigabe", "Import preview and approval"),
    permission: "purchasing.write",
    state: "own",
    category: "module",
    dataNeeds: ["supplier.importPreview", "supplier.importBatches"],
  },
  history: {
    label: text(
      "Bestellungen, Preisverlauf und Lieferzuverlässigkeit",
      "Orders, price and delivery history",
    ),
    permission: "purchasing.prices.read",
    state: "none",
    category: "table",
    dataNeeds: ["supplier.orders", "supplier.prices", "supplier.reliability"],
  },
} as const satisfies Record<
  SupplierComponentKey,
  Pick<
    StudioComplexComponent,
    "label" | "permission" | "license" | "state" | "category" | "dataNeeds"
  >
>;

const quickComponents: readonly SupplierComponentKey[] = [
  "overview",
  "documents",
  "sources",
  "history",
];
function componentAvailableInQuick(key: SupplierComponentKey) {
  return quickComponents.includes(key);
}
const components: readonly StudioComplexComponent[] = (
  Object.keys(supplierStudioComponentIds) as SupplierComponentKey[]
).map((key) => ({
  ...componentSpecs[key],
  id: supplierStudioComponentIds[key],
  entities: ["supplier"],
  views: componentAvailableInQuick(key)
    ? supplierViewKeys
    : [supplierDetailStudioViewKey],
  modes: ["view", "edit"],
  description: text(
    "Verwendet die native Einkaufsfunktion und deren Berechtigungen.",
    "Uses the native Purchasing function and its permissions.",
  ),
  minSpan: 12,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  preview: "synthetic",
  version: 1,
}));

const field = (key: SupplierStudioFieldKey): StudioNode => ({
  id: `field-${key}`,
  kind: "field",
  fieldId: `purchasing.supplier.${key}`,
  span: 6,
});
const panel = (key: SupplierComponentKey): StudioNode => ({
  id: `panel-${key}`,
  kind: "registered",
  componentId: supplierStudioComponentIds[key],
  span: 12,
});
const general = () => [
  field("number"),
  field("sequenceNumber"),
  field("legacyNumber"),
  field("ownCustomerNumber"),
  field("legalForm"),
  field("website"),
  field("active"),
  field("groupId"),
];
const payment = () => [
  field("defaultPurchaseCurrency"),
  field("defaultPaymentTermId"),
  field("defaultPaymentMethodId"),
  field("defaultLeadTimeDays"),
];

export function supplierStandardLayout(
  locale: "de" | "en",
  presentation: "quick" | "detail",
): StudioLayout {
  function tab(
    id: string,
    title: StudioText,
    children: StudioNode[],
  ): StudioContainerNode {
    return {
      id,
      kind: "tab",
      title: title[locale],
      span: 12,
      children: [
        { id: `${id}-content`, kind: "tabContent", span: 12, children },
      ],
    };
  }
  function entry(
    id: string,
    title: StudioText,
    children: StudioNode[],
    icon: StudioContainerNode["icon"],
  ): StudioContainerNode {
    return {
      id,
      kind: "navItem",
      title: title[locale],
      span: 12,
      children,
      icon,
    };
  }
  if (presentation === "quick") {
    return {
      schemaVersion: 2,
      layoutType: "tabs",
      nodes: [
        {
          id: "supplier-quick-tabs",
          kind: "tabs",
          span: 12,
          children: [
            {
              ...tab("master", master, [
                ...general(),
                field("blocked"),
                panel("overview"),
              ]),
              isDefault: true,
            },
            tab("contacts", componentSpecs.documents.label, [
              panel("documents"),
            ]),
            tab("commercial", commercial, payment()),
            tab("sources", componentSpecs.sources.label, [panel("sources")]),
            tab("history", text("Historie", "History"), [panel("history")]),
          ],
        },
      ],
    };
  }
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "supplier-navigation",
        kind: "navigation",
        span: 12,
        children: [
          {
            ...entry(
              "overview",
              text("Übersicht", "Overview"),
              [field("name"), field("blocked"), panel("overview")],
              "overview",
            ),
            isDefault: true,
          },
          entry("general", master, general(), "details"),
          entry(
            "contacts",
            componentSpecs.documents.label,
            [panel("documents")],
            "contact",
          ),
          entry("payment", commercial, payment(), "details"),
          entry(
            "order-conditions",
            componentSpecs.conditions.label,
            [panel("conditions")],
            "settings",
          ),
          entry(
            "sources",
            componentSpecs.sources.label,
            [panel("sources")],
            "stock",
          ),
          entry(
            "price-lists",
            componentSpecs.priceLists.label,
            [panel("priceLists")],
            "details",
          ),
          entry(
            "dropshipping",
            componentSpecs.dropshipping.label,
            [panel("dropshipping")],
            "stock",
          ),
          entry("stock", componentSpecs.stock.label, [panel("stock")], "stock"),
          entry(
            "feeds",
            componentSpecs.feeds.label,
            [panel("feeds")],
            "documents",
          ),
          entry(
            "import",
            componentSpecs.import.label,
            [panel("import")],
            "documents",
          ),
          entry(
            "history",
            text("Historie", "History"),
            [panel("history")],
            "details",
          ),
        ],
      },
    ],
  };
}

export const supplierDetailStudioView = {
  key: supplierDetailStudioViewKey,
  module: "purchasing",
  entity: "supplier",
  label: text("Lieferant – Details", "Supplier – Details"),
  fields,
  modes: ["view", "edit"],
  layoutTypes: ["tree", "tabs", "hybrid", "form"],
  conditionSources: [
    {
      id: "supplier.active",
      label: text("Lieferantenprofil aktiv", "Supplier profile active"),
      type: "boolean",
    },
    {
      id: "supplier.partnerBlocked",
      label: text("Geschäftspartner gesperrt", "Business partner blocked"),
      type: "boolean",
    },
  ],
  previewContexts: [
    {
      id: "active-supplier",
      label: text("Aktiver Lieferant", "Active supplier"),
      values: { "supplier.active": true, "supplier.partnerBlocked": false },
    },
    {
      id: "archived-supplier",
      label: text("Archiviertes Profil", "Archived profile"),
      values: { "supplier.active": false, "supplier.partnerBlocked": false },
    },
    {
      id: "blocked-partner",
      label: text(
        "Gesperrter Partner, aktives Profil",
        "Blocked partner, active profile",
      ),
      values: { "supplier.active": true, "supplier.partnerBlocked": true },
    },
  ],
  complexComponents: components,
  standardLayout: supplierStandardLayout("en", "detail"),
} as const satisfies StudioView;

export const supplierQuickStudioView = {
  ...supplierDetailStudioView,
  key: supplierQuickStudioViewKey,
  label: text("Lieferant – Schnellbearbeitung", "Supplier – Quick edit"),
  layoutTypes: ["tabs", "form"],
  complexComponents: components
    .filter(({ views }) => views.includes(supplierQuickStudioViewKey))
    .map((component) =>
      component.id === supplierStudioComponentIds.sources
        ? { ...component, state: "none" as const }
        : component,
    ),
  standardLayout: supplierStandardLayout("en", "quick"),
} as const satisfies StudioView;

const supplierId = "purchasing.supplier.list";
const purchasing = text("Einkauf", "Purchasing");
type SupplierTableColumn = readonly [
  id: string,
  label: StudioText,
  renderer: StudioTableRenderer,
  sample: StudioTableColumn["sample"],
  width: number,
  visible?: boolean,
];

function table(
  definition: Omit<
    StudioTableDefinition,
    | "module"
    | "entity"
    | "schemaVersion"
    | "features"
    | "columns"
    | "sorts"
    | "standardLayout"
  >,
  specs: readonly SupplierTableColumn[],
  defaultSort?: string,
): StudioTableDefinition {
  const columns = specs.map(
    (
      [id, label, renderer, sample, width, visible = true],
      defaultPosition,
    ): StudioTableColumn => ({
      id,
      tableId: definition.id,
      label,
      description: label,
      category: purchasing,
      dataType: renderer,
      renderer,
      sample,
      defaultPosition,
      defaultVisible: visible,
      defaultWidth: width,
      minWidth: 80,
      maxWidth: 600,
      sortable: Boolean(defaultSort),
      filterable: false,
      fixable: true,
      exportable: false,
      protected: id === (definition.id === supplierId ? "name" : specs[0]?.[0]),
      formats:
        renderer === "text" ? ["default", "truncate", "wrap"] : ["default"],
      introducedIn: 7,
      status: "active",
    }),
  );
  return {
    ...definition,
    module: "purchasing",
    entity: "supplier",
    schemaVersion: 1,
    columns,
    sorts: columns
      .filter(({ sortable }) => sortable)
      .map(({ id, label }) => ({
        id,
        label,
        queryKey: id,
        directions: studioTableDirections,
      })),
    features: {
      pinning: true,
      densities: studioTableDensities,
      multipleSort: false,
      exports: [],
    },
    standardLayout: {
      tableId: definition.id,
      schemaVersion: 1,
      columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
        id,
        visible: defaultVisible,
        width: defaultWidth,
      })),
      sorting: defaultSort ? [{ id: defaultSort, direction: "asc" }] : [],
      filters: definition.filters.map(({ id, standardVisible }) => ({
        id,
        visible: standardVisible,
      })),
      options: { ...studioTableDefaultOptions },
    },
  };
}

const listFilters: readonly StudioTableFilter[] = [
  {
    id: "q",
    queryKey: "q",
    label: text("Lieferanten suchen", "Find suppliers"),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    standardVisible: true,
    maxLength: 120,
  },
  {
    id: "state",
    queryKey: "state",
    label: text("Status", "Status"),
    group: "directory",
    dataType: "enum",
    operators: ["equals"],
    standardVisible: true,
    values: ["active", "archived"],
  },
  {
    id: "groupId",
    queryKey: "groupId",
    label: text("Lieferantengruppe", "Supplier group"),
    group: "directory",
    dataType: "native",
    operators: ["equals"],
    nativeOnly: true,
    standardVisible: true,
    protected: true,
  },
];

export const supplierListTable = table(
  {
    id: supplierId,
    viewKey: supplierId,
    adapterId: "purchasing.suppliers.page",
    label: text("Lieferantenübersicht", "Supplier list"),
    permission: "purchasing.read",
    writePermission: "purchasing.write",
    legacyPreferenceId: "purchasing.suppliers",
    rowSelection: "single",
    pagination: { mode: "server", pageSize: 30, maxPageSize: 100 },
    filters: listFilters,
    actions: [
      {
        id: "open",
        label: text("Lieferant öffnen", "Open supplier"),
        placement: "row",
        protected: true,
      },
      {
        id: "create",
        label: text("Lieferant anlegen", "Create supplier"),
        permission: "purchasing.write",
        placement: "table",
        protected: true,
      },
    ],
  },
  [
    [
      "number",
      text("Lieferantennr.", "Supplier no."),
      "text",
      "SUP-01042",
      120,
    ],
    ["name", text("Name", "Name"), "text", "Nordhafen Musterbedarf", 240],
    ["groupName", text("Gruppe", "Group"), "text", "Büromaterial", 180],
    ["active", text("Status", "Status"), "status", true, 125],
    [
      "ownCustomerNumber",
      text("Eigene Kundennr.", "Your customer no."),
      "text",
      "000124",
      180,
      false,
    ],
  ],
  "name",
);

const sourceId = "purchasing.supplier.sources.list";
export const supplierSourcesTable = table(
  {
    id: sourceId,
    viewKey: sourceId,
    adapterId: "purchasing.supplier.sources.page",
    label: text(
      "Lieferantenartikel und Bezugsquellen",
      "Supplier items and sources",
    ),
    permission: "purchasing.read",
    writePermission: "purchasing.write",
    license: "module:inventory",
    rowSelection: "none",
    pagination: { mode: "server", pageSize: 30, maxPageSize: 100 },
    filters: [],
    actions: [],
  },
  [
    [
      "supplierSku",
      text("Lieferantenartikelnummer", "Supplier item number"),
      "text",
      "VND-294",
      170,
    ],
    ["article", text("Artikel", "Item"), "reference", "Example item", 240],
    [
      "supplierLabel",
      text("Lieferantenbezeichnung", "Supplier item name"),
      "text",
      "Example supplier item",
      220,
    ],
    ["leadTimeDays", text("Lieferzeit", "Lead time"), "integer", 5, 135],
    [
      "packagingUnit",
      text("Verpackungseinheit", "Packaging unit"),
      "text",
      "Box · 1:10",
      160,
    ],
    ["dropshipping", text("Direktversand", "Dropshipping"), "text", "DE", 150],
    [
      "productUrl",
      text("Produktlink", "Product link"),
      "text",
      "https://supplier.example/item",
      150,
    ],
    ["status", text("Status", "Status"), "status", "Preferred", 140],
  ],
);
const priceListId = "purchasing.supplier.price-lists.list";
export const supplierPriceListsTable = table(
  {
    id: priceListId,
    viewKey: priceListId,
    adapterId: "purchasing.supplier.price-lists.page",
    label: text("Lieferantenpreislisten", "Supplier price lists"),
    permission: "purchasing.prices.read",
    writePermission: "purchasing.prices.write",
    license: "module:inventory",
    rowSelection: "single",
    pagination: { mode: "server", pageSize: 10, maxPageSize: 100 },
    filters: [],
    actions: [],
  },
  [
    ["revision", text("Fassung", "Edition"), "integer", 1, 120],
    ["code", text("Code", "Code"), "text", "2026-A", 130],
    ["name", text("Name", "Name"), "text", "Example price list", 220],
    ["currency", text("Währung", "Currency"), "text", "EUR", 100],
    ["validFrom", text("Gültig ab", "Valid from"), "date", "2026-01-01", 130],
    [
      "validUntil",
      text("Gültig bis", "Valid through"),
      "date",
      "2026-12-31",
      130,
    ],
    ["entryCount", text("Positionen", "Items"), "integer", 42, 105],
  ],
);
const stockId = "purchasing.supplier.stock.list";
export const supplierStockTable = table(
  {
    id: stockId,
    viewKey: stockId,
    adapterId: "purchasing.supplier.stock-observations.page",
    label: text("Gemeldete Lieferantenbestände", "Reported supplier stock"),
    permission: "purchasing.stock.read",
    writePermission: "purchasing.stock.write",
    rowSelection: "none",
    pagination: { mode: "server", pageSize: 30, maxPageSize: 100 },
    filters: [],
    actions: [],
  },
  [
    [
      "supplierSku",
      text("Lieferantenartikelnummer", "Supplier item number"),
      "text",
      "VND-294",
      180,
    ],
    ["status", text("Status", "Status"), "status", "Fresh", 140],
    [
      "quantity",
      text("Gemeldete Menge", "Reported quantity"),
      "quantity",
      120,
      150,
    ],
    [
      "observedAt",
      text("Gemeldet am", "Reported at"),
      "dateTime",
      "2026-01-02T10:00:00Z",
      185,
    ],
  ],
);
export const supplierStudioTables = [
  supplierListTable,
  supplierSourcesTable,
  supplierPriceListsTable,
  supplierStockTable,
] as const;
