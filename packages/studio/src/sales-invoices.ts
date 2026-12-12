import {
  salesInvoiceListSorts,
  salesInvoiceSourceStates,
} from "../../schemas/src/sales-invoice-list.ts";
import type {
  StudioComplexComponent,
  StudioField,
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
  type StudioTableRenderer,
} from "./table.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const title = text("Rechnungen", "Invoices");
const category = text("Belegdaten", "Document details");
const salesRead = "sales.read";
const modes = ["view"] as const;

export const salesInvoiceListTableId = "sales.invoices";
export const salesInvoiceListStudioKey = "sales.invoice.list";
export const salesInvoiceQuickStudioKey = "sales.invoice.quick";
export const salesInvoiceDetailStudioKey = "sales.invoice.detail";

export const salesInvoiceColumns = [
  "reference",
  "issuedOn",
  "customerName",
  "total",
  "sourceStatus",
  "orderReferences",
  "deliveryReferences",
] as const;
export type SalesInvoiceColumn = (typeof salesInvoiceColumns)[number];

const metadata = {
  reference: [text("Rechnung", "Invoice"), "reference", "INV-2026-001042", 170],
  issuedOn: [text("Ausgestellt am", "Issued on"), "date", "2026-12-03", 132],
  customerName: [
    text("Kunde", "Customer"),
    "text",
    "Nordlicht Technik GmbH",
    210,
  ],
  total: [text("Gesamtbetrag", "Total"), "currency", "1190.00 EUR", 145],
  sourceStatus: [text("Herkunft", "Source status"), "status", "Checked", 160],
  orderReferences: [
    text("Quellaufträge", "Source orders"),
    "reference",
    "AU-2026-1042",
    175,
  ],
  deliveryReferences: [
    text("Quelllieferungen", "Source deliveries"),
    "reference",
    "LS-2026-001042",
    175,
  ],
} satisfies Record<
  SalesInvoiceColumn,
  [StudioText, StudioTableRenderer, string, number]
>;

const columns: StudioTableColumn[] = salesInvoiceColumns.map(
  (id, defaultPosition) => {
    const [label, renderer, sample, defaultWidth] = metadata[id];
    return {
      id,
      tableId: salesInvoiceListTableId,
      category,
      label,
      description: label,
      renderer,
      dataType: renderer,
      sample,
      defaultWidth,
      minWidth: 80,
      maxWidth: 600,
      defaultPosition,
      defaultVisible: id !== "deliveryReferences",
      protected: id === "reference",
      sortable: salesInvoiceListSorts.some((sort) => sort === id),
      filterable: id !== "issuedOn" && id !== "total",
      fixable: true,
      exportable: false,
      formats:
        renderer === "date"
          ? ["default", "short", "long"]
          : renderer === "reference"
            ? ["default", "truncate", "wrap"]
            : ["default"],
      introducedIn: 1,
      status: "active",
    };
  },
);

const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    queryKey: "q",
    label: text("Rechnung, Kunde oder Quelle", "Invoice, customer or source"),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    maxLength: 160,
    standardVisible: true,
  },
  {
    id: "sourceStatus",
    queryKey: "sourceStatus",
    label: text("Herkunft", "Source status"),
    group: "lifecycle",
    dataType: "enum",
    values: salesInvoiceSourceStates,
    operators: ["equals"],
    standardVisible: true,
  },
];

export const salesInvoiceListTable = {
  id: salesInvoiceListTableId,
  viewKey: salesInvoiceListStudioKey,
  module: "sales",
  entity: "invoice",
  label: title,
  adapterId: salesInvoiceListTableId,
  permission: salesRead,
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: salesInvoiceListSorts.map((id) => ({
    id,
    queryKey: id,
    label: metadata[id][0],
    directions: studioTableDirections,
  })),
  pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
  rowSelection: "none",
  actions: [],
  features: {
    pinning: true,
    densities: studioTableDensities,
    multipleSort: false,
    exports: [],
  },
  standardLayout: {
    tableId: salesInvoiceListTableId,
    schemaVersion: 1,
    columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
      id,
      visible: defaultVisible,
      width: defaultWidth,
    })),
    sorting: [{ id: "issuedOn", direction: "desc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;

export const salesInvoiceFieldIds = {
  issuedOn: "sales.invoice.issuedOn",
  customerName: "sales.invoice.customerName",
  total: "sales.invoice.total",
} as const;

const fields: readonly StudioField[] = (
  ["issuedOn", "customerName", "total"] as const
).map((binding) => ({
  id: salesInvoiceFieldIds[binding],
  module: "sales",
  entity: "invoice",
  binding,
  label: metadata[binding][0],
  category,
  sample: metadata[binding][2],
  dataType: "string",
  control: "text",
  defaultSpan: 6,
  allowedSpans: [4, 6, 8, 12],
  requiredIn: [],
  readOnlyIn: modes,
  modes,
  readPermission: salesRead,
  writePermission: null,
  introducedIn: 1,
  status: "active",
}));

export const salesInvoiceComponentIds = {
  overview: "sales.invoice.overview",
  positions: "sales.invoice.positions",
  allocations: "sales.invoice.allocations",
} as const;

const sections = {
  overview: text("Übersicht", "Overview"),
  positions: text("Positionen", "Line items"),
  allocations: text("Zuordnungen", "Source allocations"),
};
const sectionIds = ["overview", "positions", "allocations"] as const;
type Section = (typeof sectionIds)[number];

const components: readonly StudioComplexComponent[] = sectionIds.map(
  (section) => ({
    id: salesInvoiceComponentIds[section],
    label: sections[section],
    category: section === "overview" ? "information" : "table",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.record"],
    state: "none",
    preview: "synthetic",
    version: 1,
  }),
);

function sectionContent(section: Section): StudioNode[] {
  return [
    ...(section === "overview"
      ? fields.map((field): StudioNode => ({
          id: `field-${field.binding}`,
          kind: "field",
          fieldId: field.id,
          span: 6,
        }))
      : []),
    {
      id: `panel-${section}`,
      kind: "registered",
      componentId: salesInvoiceComponentIds[section],
      span: 12,
    },
  ];
}

export function salesInvoiceQuickStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-invoice-tabs",
        kind: "tabs",
        span: 12,
        children: sectionIds.map((section) => ({
          id: section,
          kind: "tab",
          title: sections[section][locale],
          span: 12,
          isDefault: section === "allocations",
          children: [
            {
              id: `${section}-content`,
              kind: "tabContent",
              span: 12,
              children: sectionContent(section),
            },
          ],
        })),
      },
    ],
  };
}

export function salesInvoiceDetailStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "invoice-navigation",
        kind: "navigation",
        span: 12,
        children: sectionIds.map((section) => ({
          id: section,
          kind: "navItem",
          title: sections[section][locale],
          span: 12,
          isDefault: section === "overview",
          children: sectionContent(section),
        })),
      },
    ],
  };
}

const common = {
  module: "sales",
  entity: "invoice",
  modes,
  fields,
  complexComponents: components,
  previewContexts: [
    {
      id: "synthetic-invoice",
      label: text("Beispielrechnung", "Sample invoice"),
      mode: "view",
      values: {},
    },
  ],
} satisfies Omit<
  StudioView,
  "key" | "label" | "layoutTypes" | "standardLayout"
>;

export const salesInvoiceQuickStudioView = {
  ...common,
  key: salesInvoiceQuickStudioKey,
  label: text("Rechnungs-Schnellansicht", "Invoice quick view"),
  layoutTypes: ["tabs"],
  standardLayout: salesInvoiceQuickStandardLayout("en"),
} satisfies StudioView;

export const salesInvoiceDetailStudioView = {
  ...common,
  key: salesInvoiceDetailStudioKey,
  label: text("Rechnungsakte", "Invoice record"),
  layoutTypes: ["tree"],
  standardLayout: salesInvoiceDetailStandardLayout("en"),
} satisfies StudioView;
