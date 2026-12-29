import type {
  StudioComplexComponent,
  StudioContainerNode,
  StudioField,
  StudioIcon,
  StudioLayout,
  StudioNode,
  StudioText,
  StudioView,
} from "./layout.ts";
import {
  studioTableDefaultOptions,
  studioTableDensities,
  studioTableDirections,
  type StudioTableColumn,
  type StudioTableDefinition,
  type StudioTableFilter,
} from "./table.ts";

export const customerQuickStudioViewKey = "sales.customer.quick";
export const customerDetailStudioViewKey = "sales.customer.detail";

const text = (de: string, en: string): StudioText => ({ de, en });
const general = text("Stammdaten", "Master data");
const sales = text("Vertrieb", "Sales");
const terms = text("Konditionen", "Terms");
const read = "sales.read";
const write = "sales.write";
const modes = ["view", "edit"] as const;

const fieldMetadata = {
  number: [text("Kundennummer", "Customer number"), general, "K-1042"],
  sequenceNumber: [text("Laufende Nummer", "Sequence number"), general, "1042"],
  legacyNumber: [text("Altnummer", "Legacy number"), general, "ALT-4782"],
  name: [text("Name", "Name"), general, "Nordlicht Technik GmbH"],
  blocked: [text("Partnersperre", "Partner block"), general, "—"],
  customerSince: [text("Kunde seit", "Customer since"), general, "2024-06-03"],
  legalForm: [text("Rechtsform", "Legal form"), general, "GmbH"],
  industry: [text("Branche", "Industry"), general, "Messtechnik"],
  website: [text("Website", "Website"), general, "https://example.invalid"],
  registryNumber: [
    text("Handelsregisternummer", "Registration number"),
    general,
    "HRB 6402",
  ],
  registryCountry: [
    text("Registerland", "Register country"),
    general,
    "DE",
    "enum",
  ],
  registryAuthority: [
    text("Registerbehörde", "Register authority"),
    general,
    "Amtsgericht Kiel",
  ],
  active: [
    text("Kundenstatus", "Customer status"),
    general,
    "Aktiv",
    "boolean",
  ],
  groupId: [text("Gruppe", "Group"), sales, "Handel", "reference"],
  territoryId: [
    text("Vertriebsgebiet", "Sales territory"),
    sales,
    "Nord",
    "reference",
  ],
  assignedEmployeeUserId: [
    text("Vertriebsmitarbeiter", "Sales employee"),
    sales,
    "Jana Becker",
    "reference",
  ],
  defaultBusinessType: [
    text("Standard-Geschäftstyp", "Default business type"),
    terms,
    "B2B",
    "enum",
  ],
  defaultCurrency: [
    text("Standardwährung", "Default currency"),
    terms,
    "EUR",
    "enum",
  ],
  defaultPaymentMethodId: [
    text("Standardzahlungsart", "Default payment method"),
    terms,
    "Überweisung",
    "reference",
  ],
  defaultPaymentTermId: [
    text("Standardzahlungsbedingung", "Default payment term"),
    terms,
    "30 Tage",
    "reference",
  ],
  deliveryTerms: [
    text("Lieferbedingungen", "Delivery terms"),
    terms,
    "Anlieferung Mo–Fr",
  ],
  dispatchInstructions: [
    text("Interne Versandhinweise", "Internal dispatch instructions"),
    terms,
    "Rampe B",
  ],
} as const satisfies Record<
  string,
  readonly [StudioText, StudioText, string, StudioField["dataType"]?]
>;

export type CustomerStudioField = keyof typeof fieldMetadata;
const fieldKeys = Object.keys(fieldMetadata) as CustomerStudioField[];
export const customerStudioFieldIds = Object.fromEntries(
  fieldKeys.map((key) => [key, `sales.customer.${key}`]),
) as Record<CustomerStudioField, string>;

const immutable = new Set<CustomerStudioField>([
  "number",
  "sequenceNumber",
  "legacyNumber",
  "name",
  "blocked",
]);

const fields: readonly StudioField[] = fieldKeys.map((key) => {
  const [label, category, sample, type] = fieldMetadata[key];
  const dataType = type ?? "string";
  const control =
    dataType === "boolean"
      ? "checkbox"
      : dataType === "reference"
        ? "reference"
        : dataType === "enum"
          ? "select"
          : "text";
  return {
    id: customerStudioFieldIds[key],
    module: "sales",
    entity: "customer",
    binding: key,
    label,
    category,
    sample,
    dataType,
    control,
    defaultSpan: 6,
    allowedSpans: [4, 6, 8, 12],
    requiredIn: [],
    readOnlyIn: immutable.has(key) ? modes : ["view"],
    modes,
    readPermission: read,
    writePermission: immutable.has(key)
      ? null
      : key === "assignedEmployeeUserId"
        ? "sales.settings"
        : write,
    introducedIn: 1,
    status: "active",
  };
});

export const customerStudioComponentIds = {
  partner: "sales.customer.shared-partner",
  addresses: "sales.customer.shared-addresses",
  contacts: "sales.customer.shared-contacts",
  salesHistory: "sales.customer.sales-history",
  salesMetrics: "sales.customer.sales-metrics",
  commerce: "sales.customer.commerce",
  financeHistory: "sales.customer.finance-history",
  logisticsHistory: "sales.customer.logistics-history",
  changeHistory: "sales.customer.change-history",
  communication: "sales.customer.communication",
  taxIdentifiers: "sales.customer.tax-identifiers",
} as const;

type ComponentKey = keyof typeof customerStudioComponentIds;
const componentMetadata = {
  partner: {
    label: text("Gemeinsame Stammdaten", "Shared partner details"),
    description: text(
      "Autorisierte CRM-Identität mit nativem Detailzugriff.",
      "Authorized CRM identity with a native drilldown.",
    ),
    permission: "crm.read",
    dataNeeds: ["crm.partner"],
  },
  addresses: {
    label: text("Adressen", "Addresses"),
    description: text(
      "Autorisierte CRM-Hauptadresse mit Link zur Adressverwaltung.",
      "Authorized CRM main address with a link to address management.",
    ),
    permission: "crm.read",
    dataNeeds: ["crm.partner"],
  },
  contacts: {
    label: text("Ansprechpartner", "Contacts"),
    description: text(
      "Autorisierter bevorzugter CRM-Kontakt mit Link zur Ansprechpartnerverwaltung.",
      "Authorized preferred CRM contact with a link to contact management.",
    ),
    permission: "crm.read",
    dataNeeds: ["crm.partner"],
  },
  salesHistory: {
    label: text("Vertriebsbelege", "Sales documents"),
    description: text(
      "Filterbare Angebote, Aufträge, Lieferungen, Rechnungen und Korrekturen mit nativen Belegzugängen.",
      "Filterable offers, orders, deliveries, invoices and corrections with native record access.",
    ),
    permission: "sales.read",
    dataNeeds: ["sales.partner.history"],
  },
  commerce: {
    label: text("E-Commerce", "E-commerce"),
    description: text(
      "Zeigt autorisierte externe Kunden-IDs, Plattformkonten und Verkaufskanäle.",
      "Shows authorized external customer IDs, platform accounts and sales channels.",
    ),
    permission: "commerce.read",
    dataNeeds: ["commerce.partner.customer-context"],
  },
  salesMetrics: {
    label: text("Verkaufskennzahlen", "Sales totals"),
    description: text(
      "Auftragsvolumen und berechtigte Finance-Kennzahlen je Währung.",
      "Order volume and authorized Finance totals by currency.",
    ),
    permission: "sales.read",
    dataNeeds: ["sales.partner.metrics"],
  },
  financeHistory: {
    label: text(
      "Offene Posten und Finanzhistorie",
      "Open items and Finance history",
    ),
    description: text(
      "Die native Finanzansicht prüft den Zugriff auf Posten und Zahlungen.",
      "The native Finance view authorizes open items and payment history.",
    ),
    permission: "finance.read",
    dataNeeds: ["finance.partner.history"],
  },
  logisticsHistory: {
    label: text("Lieferungen und Retouren", "Shipments and returns"),
    description: text(
      "Native Logistikverwaltung mit geschützten Beleglinks.",
      "Native Logistics with protected record links.",
    ),
    permission: "logistics.read",
    dataNeeds: ["logistics.partner.history"],
  },
  changeHistory: {
    label: text("Änderungshistorie", "Change history"),
    description: text(
      "Autorisierte Ereignisse aus der CRM-Partnerakte.",
      "Authorized change events from the CRM partner record.",
    ),
    permission: "crm.partner.audit.read",
    dataNeeds: ["crm.partner.changes"],
  },
  communication: {
    label: text("Kommunikation und Notizen", "Communication and notes"),
    description: text(
      "Öffnet die CRM-Partnerakte für die vorhandenen Notizen.",
      "Opens the CRM partner record for existing notes.",
    ),
    permission: "crm.read",
    dataNeeds: [],
  },
  taxIdentifiers: {
    label: text("Steueridentifikatoren", "Tax identifiers"),
    description: text(
      "Die geschützte CRM-Steuersektion behält ihre eigene Berechtigung und Version.",
      "The protected CRM tax section retains independent authorization and versioning.",
    ),
    permission: "crm.partner.tax.manage",
    dataNeeds: [],
  },
} satisfies Record<
  ComponentKey,
  Pick<
    StudioComplexComponent,
    "label" | "description" | "permission" | "dataNeeds"
  >
>;

const fullOnly = new Set<ComponentKey>([
  "financeHistory",
  "logisticsHistory",
  "communication",
  "taxIdentifiers",
]);
const components: readonly StudioComplexComponent[] = (
  Object.keys(customerStudioComponentIds) as ComponentKey[]
).map((key) => ({
  ...componentMetadata[key],
  id: customerStudioComponentIds[key],
  category:
    key === "salesHistory" || key.endsWith("History") ? "table" : "module",
  entities: ["customer"],
  views: fullOnly.has(key)
    ? [customerDetailStudioViewKey]
    : [customerQuickStudioViewKey, customerDetailStudioViewKey],
  modes,
  minSpan: 8,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  state: key === "taxIdentifiers" || key === "commerce" || key.endsWith("History") ? "own" : "none",
  ...(key === "commerce" ? { license: "commerce" } : {}),
  preview: "synthetic",
  version: 1,
}));

const summaryFields: CustomerStudioField[] = [
  "name",
  "number",
  "active",
  "blocked",
];
const masterFields: CustomerStudioField[] = [
  "customerSince",
  "groupId",
  "legalForm",
  "industry",
  "website",
  "registryNumber",
  "registryCountry",
  "registryAuthority",
  "sequenceNumber",
  "legacyNumber",
];
const salesFields: CustomerStudioField[] = [
  "territoryId",
  "assignedEmployeeUserId",
];
const termsFields: CustomerStudioField[] = [
  "defaultBusinessType",
  "defaultCurrency",
  "defaultPaymentMethodId",
  "defaultPaymentTermId",
  "deliveryTerms",
  "dispatchInstructions",
];

function field(key: CustomerStudioField): StudioNode {
  return {
    id: `field-${key}`,
    kind: "field",
    fieldId: customerStudioFieldIds[key],
    span: 6,
  };
}

function panel(key: ComponentKey): StudioNode {
  return {
    id: `panel-${key}`,
    kind: "registered",
    componentId: customerStudioComponentIds[key],
    span: 12,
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

function entry(
  id: string,
  title: string,
  icon: StudioIcon,
  children: StudioNode[],
): StudioContainerNode {
  return { id, kind: "navItem", title, icon, span: 12, children };
}

export function customerQuickStandardLayout(locale: "de" | "en"): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-customer-tabs",
        kind: "tabs",
        span: 12,
        children: [
          tab(
            "master",
            general[locale],
            [...summaryFields, ...masterFields].map(field),
          ),
          tab("addresses", componentMetadata.addresses.label[locale], [
            panel("addresses"),
          ]),
          tab("contacts", componentMetadata.contacts.label[locale], [
            panel("contacts"),
          ]),
          tab("sales", sales[locale], salesFields.map(field)),
          tab("terms", terms[locale], termsFields.map(field)),
          tab("documents", text("Belege", "Documents")[locale], [
            panel("salesMetrics"),
            panel("salesHistory"),
          ]),
          tab("commerce", componentMetadata.commerce.label[locale], [
            panel("commerce"),
          ]),
          tab("history", text("Historie", "History")[locale], [
            panel("changeHistory"),
          ]),
        ],
      },
    ],
  };
}

export function customerDetailStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "customer-navigation",
        kind: "navigation",
        span: 12,
        children: [
          entry("overview", text("Übersicht", "Overview")[locale], "overview", [
            ...summaryFields.map(field),
            panel("partner"),
          ]),
          {
            id: "master",
            kind: "navGroup",
            title: general[locale],
            span: 12,
            children: [
              entry(
                "general",
                text("Allgemein", "General")[locale],
                "details",
                masterFields.map(field),
              ),
              entry(
                "addresses",
                componentMetadata.addresses.label[locale],
                "address",
                [panel("addresses")],
              ),
              entry(
                "contacts",
                componentMetadata.contacts.label[locale],
                "contact",
                [panel("contacts")],
              ),
            ],
          },
          {
            id: "commercial",
            kind: "navGroup",
            title: text("Kaufmännische Daten", "Commercial data")[locale],
            span: 12,
            children: [
              entry("terms", terms[locale], "details", termsFields.map(field)),
              entry(
                "tax",
                text("Steuerinformationen", "Tax information")[locale],
                "details",
                [panel("taxIdentifiers")],
              ),
            ],
          },
          entry("sales", sales[locale], "sales", salesFields.map(field)),
          entry("documents", text("Belege", "Documents")[locale], "documents", [
            panel("salesMetrics"),
            panel("salesHistory"),
          ]),
          entry(
            "finance",
            text("Offene Posten", "Open items")[locale],
            "documents",
            [panel("financeHistory")],
          ),
          entry(
            "logistics",
            componentMetadata.logisticsHistory.label[locale],
            "stock",
            [panel("logisticsHistory")],
          ),
          entry(
            "communication",
            text("Kommunikation", "Communication")[locale],
            "communication",
            [panel("communication")],
          ),
          entry("commerce", componentMetadata.commerce.label[locale], "documents", [
            panel("commerce"),
          ]),
          entry("history", text("Historie", "History")[locale], "documents", [
            panel("changeHistory"),
          ]),
        ],
      },
    ],
  };
}

const statusPreview = {
  conditionSources: [
    {
      id: customerStudioFieldIds.active,
      type: "boolean",
      label: fieldMetadata.active[0],
    },
    {
      id: customerStudioFieldIds.blocked,
      type: "boolean",
      label: fieldMetadata.blocked[0],
    },
  ],
  previewContexts: [
    {
      id: "synthetic-active-customer",
      label: text("Aktiver Kunde", "Active customer"),
      mode: "edit",
      values: {
        [customerStudioFieldIds.active]: true,
        [customerStudioFieldIds.blocked]: false,
      },
    },
    {
      id: "synthetic-archived-customer",
      label: text("Archivierter Kunde", "Archived customer"),
      mode: "view",
      values: {
        [customerStudioFieldIds.active]: false,
        [customerStudioFieldIds.blocked]: false,
      },
    },
  ],
} as const;

export const customerQuickStudioView = {
  ...statusPreview,
  key: customerQuickStudioViewKey,
  module: "sales",
  entity: "customer",
  label: text("Kunde – Schnellbearbeitung", "Customer – Quick edit"),
  modes,
  layoutTypes: ["tabs", "form"],
  fields,
  complexComponents: components.filter(({ views }) =>
    views.includes(customerQuickStudioViewKey),
  ),
  standardLayout: customerQuickStandardLayout("en"),
} satisfies StudioView;

export const customerDetailStudioView = {
  ...statusPreview,
  key: customerDetailStudioViewKey,
  module: "sales",
  entity: "customer",
  label: text("Kunde – Vollansicht", "Customer – Full record"),
  modes,
  layoutTypes: ["tree", "hybrid", "tabs", "form"],
  fields,
  complexComponents: components,
  standardLayout: customerDetailStandardLayout("en"),
} satisfies StudioView;

export const customerListColumns = [
  "number",
  "name",
  "groupName",
  "active",
  "territoryName",
] as const;
const tableId = "sales.customers";
const columnMetadata = {
  number: {
    fieldId: customerStudioFieldIds.number,
    ...fieldMetadata.number[0],
    sample: "K-1042",
  },
  name: {
    fieldId: customerStudioFieldIds.name,
    ...fieldMetadata.name[0],
    sample: "Nordlicht Technik GmbH",
  },
  groupName: {
    fieldId: customerStudioFieldIds.groupId,
    ...fieldMetadata.groupId[0],
    sample: "Handel",
  },
  active: {
    fieldId: customerStudioFieldIds.active,
    ...fieldMetadata.active[0],
    sample: "Aktiv",
  },
  territoryName: {
    fieldId: customerStudioFieldIds.territoryId,
    ...fieldMetadata.territoryId[0],
    sample: "Nord",
  },
} as const;
const columns: StudioTableColumn[] = customerListColumns.map(
  (id, defaultPosition) => {
    const { fieldId, de, en, sample } = columnMetadata[id];
    const label = text(de, en);
    return {
      id,
      tableId,
      fieldId,
      label,
      description: label,
      category: general,
      dataType: "text",
      renderer: "text",
      sample,
      defaultWidth: id === "name" ? 255 : 140,
      minWidth: 80,
      maxWidth: 600,
      defaultPosition,
      defaultVisible: id !== "territoryName",
      protected: id === "name",
      sortable: true,
      filterable: id !== "territoryName",
      fixable: true,
      exportable: false,
      formats: ["default", "truncate", "wrap"],
      introducedIn: 1,
      status: "active",
    };
  },
);
const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    label: text("Name oder Kundennummer", "Name or customer number"),
    group: "search",
    queryKey: "q",
    dataType: "text",
    operators: ["contains"],
    maxLength: 160,
    standardVisible: true,
  },
  {
    id: "groupId",
    label: text("Gruppe", "Group"),
    group: "directory",
    queryKey: "groupId",
    dataType: "reference",
    operators: ["equals"],
    dataSource: "sales.customer-groups",
    standardVisible: true,
  },
  {
    id: "active",
    label: fieldMetadata.active[0],
    group: "directory",
    queryKey: "active",
    dataType: "enum",
    values: ["true", "false"],
    operators: ["equals"],
    standardVisible: true,
  },
];

export const customerListTable = {
  id: tableId,
  viewKey: "sales.customer.list",
  module: "sales",
  entity: "customer",
  label: text("Kundenliste", "Customer directory"),
  adapterId: tableId,
  permission: read,
  writePermission: write,
  legacyPreferenceId: tableId,
  schemaVersion: 1,
  columns,
  filters,
  sorts: columns.map(({ id, label }) => ({
    id,
    queryKey: id,
    label,
    directions: studioTableDirections,
  })),
  pagination: { mode: "server", pageSize: 30, maxPageSize: 100 },
  rowSelection: "single",
  actions: [],
  features: {
    pinning: true,
    densities: studioTableDensities,
    multipleSort: false,
    exports: [],
  },
  standardLayout: {
    tableId,
    schemaVersion: 1,
    columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
      id,
      visible: defaultVisible,
      width: defaultWidth,
    })),
    sorting: [{ id: "name", direction: "asc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions },
  },
} satisfies StudioTableDefinition;
