import {
  salesDispatchStatusComponent,
  salesDispatchStatusNode,
} from "./sales-dispatch.ts";
import {
  salesDeliveryKinds,
  salesDeliverySorts,
} from "../../schemas/src/sales-delivery-list.ts";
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
const title = text("Lieferscheine", "Delivery notes");
const entity = "delivery";
const identity = text("Belegdaten", "Document details");
const salesRead = "sales.read";
const modes = ["view"] as const;

export const salesDeliveryColumns = [
  "reference",
  "orderReference",
  "deliveredOn",
  "kind",
  "orderRevision",
  "customerName",
] as const;

const columnOrder = [
  "reference",
  "customerName",
  "orderReference",
  "kind",
  "deliveredOn",
  "orderRevision",
] as const;
export type SalesDeliveryColumn = (typeof salesDeliveryColumns)[number];

const metadata = {
  reference: [
    text("Lieferschein", "Delivery note"),
    "reference",
    "LS-2026-001042",
    180,
  ],
  orderReference: [text("Auftrag", "Order"), "reference", "AU-2026-1042", 180],
  customerName: [text("Kunde", "Customer"), "text", "Example customer", 180],
  deliveredOn: [
    text("Geliefert am", "Delivered on"),
    "date",
    "2026-12-03",
    132,
  ],
  kind: [text("Belegtyp", "Document type"), "status", "Delivery note", 175],
  orderRevision: [
    text("Auftragsrevision", "Order revision"),
    "integer",
    2,
    134,
  ],
} satisfies Record<
  SalesDeliveryColumn,
  [StudioText, StudioTableRenderer, string | number, number]
>;

export const salesDeliveryListTableId = "sales.delivery-notes";
export const salesDeliveryListStudioKey = "sales.delivery.list";
export const salesDeliveryQuickStudioKey = "sales.delivery.quick";
export const salesDeliveryDetailStudioKey = "sales.delivery.detail";

const columns: StudioTableColumn[] = salesDeliveryColumns.map((id) => {
  const [label, renderer, sample, defaultWidth] = metadata[id];
  return {
    id,
    tableId: salesDeliveryListTableId,
    category: identity,
    label,
    description: label,
    renderer,
    dataType: renderer,
    sample,
    defaultWidth,
    minWidth: 80,
    maxWidth: 600,
    defaultPosition: columnOrder.indexOf(id),
    defaultVisible: id !== "orderRevision",
    protected: id === "reference",
    sortable: salesDeliverySorts.some((sort) => sort === id),
    filterable: id !== "deliveredOn" && id !== "orderRevision",
    fixable: true,
    exportable: false,
    formats:
      renderer === "date"
        ? ["default", "short", "long"]
        : renderer === "reference"
          ? ["default", "truncate", "wrap"]
          : ["default"],
    introducedIn: id === "customerName" ? 2 : 1,
    ...(id === "customerName" && { appendToStoredLayouts: true }),
    status: "active",
  };
});

const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    queryKey: "q",
    label: text(
      "Lieferschein, Kunde oder Auftrag",
      "Delivery note, customer or order",
    ),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    maxLength: 100,
    standardVisible: true,
  },
  {
    id: "kind",
    queryKey: "kind",
    label: text("Belegtypen", "Delivery types"),
    group: "lifecycle",
    dataType: "enum",
    values: salesDeliveryKinds,
    operators: ["equals"],
    standardVisible: true,
  },
];

export const salesDeliveryListTable = {
  id: salesDeliveryListTableId,
  viewKey: salesDeliveryListStudioKey,
  module: "sales",
  entity,
  label: title,
  adapterId: salesDeliveryListTableId,
  permission: salesRead,
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: salesDeliverySorts.map((id) => ({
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
    tableId: salesDeliveryListTableId,
    schemaVersion: 1,
    columns: columns
      .toSorted((left, right) => left.defaultPosition - right.defaultPosition)
      .map(({ id, defaultVisible, defaultWidth }) => ({
        id,
        visible: defaultVisible,
        width: defaultWidth,
      })),
    sorting: [{ id: "deliveredOn", direction: "desc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;

export const salesDeliveryFieldIds = {
  reference: "sales.delivery.reference",
  orderReference: "sales.delivery.orderReference",
  deliveredOn: "sales.delivery.deliveredOn",
  kind: "sales.delivery.kind",
  orderRevision: "sales.delivery.orderRevision",
  customerName: "sales.delivery.customerName",
  createdAt: "sales.delivery.createdAt",
  netValue: "sales.delivery.netValue",
} as const;

const detailMetadata = {
  customerName: {
    label: text("Kunde", "Customer"),
    sample: "Nordlicht Technik GmbH",
  },
  createdAt: { label: text("Angelegt am", "Created on"), sample: "2026-12-03" },
  netValue: {
    label: text("Lieferwert netto", "Net delivery value"),
    sample: "740.00 EUR",
  },
};

const fields: readonly StudioField[] = (
  [...salesDeliveryColumns, "createdAt", "netValue"] as const
).map((binding) => {
  const [label, sample] =
    binding === "customerName" ||
    binding === "createdAt" ||
    binding === "netValue"
      ? [detailMetadata[binding].label, detailMetadata[binding].sample]
      : [metadata[binding][0], metadata[binding][2]];
  return {
    id: salesDeliveryFieldIds[binding],
    module: "sales",
    entity,
    binding,
    label,
    category: identity,
    sample: String(sample),
    dataType: "string",
    control: "text",
    defaultSpan: 6,
    allowedSpans: [4, 6, 8, 12],
    requiredIn: [],
    readOnlyIn: modes,
    modes,
    readPermission: salesRead,
    writePermission: null,
    introducedIn: binding === "netValue" ? 2 : 1,
    status: "active",
  };
});

export const salesDeliveryComponentIds = {
  overview: "sales.delivery.overview",
  positions: "sales.delivery.sources",
  dispatchStatus: "sales.delivery.dispatch-status",
} as const;

const sections = {
  overview: text("Übersicht", "Overview"),
  positions: text("Positionen", "Line items"),
} as const;
const sectionIds = ["overview", "positions"] as const;
type Section = (typeof sectionIds)[number];

const components: readonly StudioComplexComponent[] = [
  ...sectionIds.map((section): StudioComplexComponent => ({
    id: salesDeliveryComponentIds[section],
    label:
      section === "positions"
        ? text("Positionen und Quellaufträge", "Line items and source orders")
        : sections[section],
    category: section === "positions" ? "table" : "information",
    entities: [entity],
    views: [salesDeliveryQuickStudioKey, salesDeliveryDetailStudioKey],
    modes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.delivery.record"],
    state: "none",
    preview: "synthetic",
    version: section === "positions" ? 2 : 1,
  })),
  salesDispatchStatusComponent(
    salesDeliveryComponentIds.dispatchStatus,
    entity,
    [salesDeliveryQuickStudioKey, salesDeliveryDetailStudioKey],
  ),
];

function sectionContent(section: Section): StudioNode[] {
  return [
    ...(section === "overview"
      ? fields
          .filter(
            ({ binding }) =>
              binding !== "reference" && binding !== "orderReference",
          )
          .map((field): StudioNode => ({
            id: `field-${field.binding}`,
            kind: "field",
            fieldId: field.id,
            span: 6,
          }))
      : []),
    {
      id: `panel-${section}`,
      kind: "registered",
      componentId: salesDeliveryComponentIds[section],
      span: 12,
    },
    ...(section === "overview"
      ? [salesDispatchStatusNode(salesDeliveryComponentIds.dispatchStatus)]
      : []),
  ];
}

export function salesDeliveryQuickStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-delivery-tabs",
        kind: "tabs",
        span: 12,
        children: sectionIds.map((section) => ({
          id: section,
          kind: "tab",
          title: sections[section][locale],
          span: 12,
          isDefault: section === "positions",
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

export function salesDeliveryDetailStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "delivery-navigation",
        kind: "navigation",
        span: 12,
        children: sectionIds.map((section) => ({
          id: section,
          kind: "navItem",
          title: sections[section][locale],
          icon: section === "overview" ? "overview" : "details",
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
  entity,
  modes,
  fields,
  complexComponents: components,
  previewContexts: [
    {
      id: "synthetic-delivery",
      label: text("Gebuchter Lieferschein", "Booked delivery note"),
      mode: "view",
      values: {},
    },
  ],
} satisfies Omit<
  StudioView,
  "key" | "label" | "layoutTypes" | "standardLayout"
>;

export const salesDeliveryQuickStudioView = {
  ...common,
  key: salesDeliveryQuickStudioKey,
  label: text("Lieferschein-Schnellansicht", "Delivery note quick view"),
  layoutTypes: ["tabs"],
  standardLayout: salesDeliveryQuickStandardLayout("en"),
} satisfies StudioView;

export const salesDeliveryDetailStudioView = {
  ...common,
  key: salesDeliveryDetailStudioKey,
  label: text("Lieferscheinakte", "Delivery note record"),
  layoutTypes: ["tree"],
  standardLayout: salesDeliveryDetailStandardLayout("en"),
} satisfies StudioView;
