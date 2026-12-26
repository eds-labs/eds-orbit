import type {
  StudioComplexComponent,
  StudioField,
  StudioLayout,
  StudioText,
  StudioView,
} from "./layout.ts";
import {
  studioTableDefaultOptions,
  studioTableDensities,
  type StudioTableColumn,
  type StudioTableDefinition,
  type StudioTableFilter,
  type StudioTableRenderer,
} from "./table.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const title = text("Versandabwicklung", "Dispatch workspace");
const category = text("Versandauftrag", "Dispatch order");
const entity = "dispatch-order";
const modes = ["view"] as const;
const logisticsRead = "logistics.read";
const salesRead = "sales.read";
const readRequirements = [salesRead] as const;

export const dispatchListTableId = "logistics.dispatch";
export const dispatchListStudioKey = "logistics.dispatch.list";
export const dispatchQuickStudioKey = "logistics.dispatch.quick";

const columns = {
  orderReference: [text("Auftrag", "Order"), "reference", "SO-2026-0012", 150],
  customerName: [text("Kunde", "Customer"), "text", "Orbit Demo", 200],
  status: [
    text("Versandstatus", "Dispatch status"),
    "status",
    "Versandbereit",
    175,
  ],
  deliveryDate: [
    text("Liefertermin", "Delivery date"),
    "date",
    "2026-12-29",
    150,
  ],
  shippingMethod: [
    text("Versandart", "Shipping method"),
    "text",
    "Standard",
    155,
  ],
  shipmentState: [
    text("Übergabe", "Handover"),
    "status",
    "Teilweise versendet",
    170,
  ],
  deliveryCount: [text("Lieferscheine", "Delivery notes"), "integer", 1, 120],
} as const satisfies Record<
  string,
  readonly [StudioText, StudioTableRenderer, string | number, number]
>;

export type DispatchColumn = keyof typeof columns;
export const dispatchColumns = Object.keys(columns) as DispatchColumn[];

const tableColumns: StudioTableColumn[] = dispatchColumns.map(
  (id, defaultPosition) => {
    const [label, renderer, sample, defaultWidth] = columns[id];
    return {
      id,
      tableId: dispatchListTableId,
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
      defaultVisible: id !== "deliveryCount",
      protected: id === "orderReference",
      sortable: false,
      filterable: [
        "orderReference",
        "customerName",
        "status",
        "deliveryDate",
        "shippingMethod",
      ].includes(id),
      fixable: true,
      exportable: false,
      formats: renderer === "date" ? ["default", "short", "long"] : ["default"],
      introducedIn: 1,
      status: "active",
      requiresPermissions: readRequirements,
    } satisfies StudioTableColumn;
  },
);

export const dispatchFilterStatuses = [
  "open",
  "ready",
  "partial",
  "blocked",
  "processing",
  "shipped",
] as const;
export type DispatchFilterStatus = (typeof dispatchFilterStatuses)[number];

const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    queryKey: "q",
    label: text("Auftrag oder Kunde", "Order or customer"),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    maxLength: 100,
    standardVisible: true,
    requiresPermissions: readRequirements,
  },
  {
    id: "status",
    queryKey: "status",
    label: columns.status[0],
    group: "lifecycle",
    dataType: "enum",
    values: dispatchFilterStatuses,
    operators: ["equals"],
    standardVisible: true,
    requiresPermissions: readRequirements,
  },
  {
    id: "from",
    queryKey: "from",
    label: text("Liefertermin ab", "Delivery date from"),
    group: "dates",
    dataType: "date",
    operators: ["equals"],
    standardVisible: true,
    requiresPermissions: readRequirements,
  },
  {
    id: "to",
    queryKey: "to",
    label: text("Liefertermin bis", "Delivery date through"),
    group: "dates",
    dataType: "date",
    operators: ["equals"],
    standardVisible: true,
    requiresPermissions: readRequirements,
  },
  {
    id: "shippingMethodId",
    queryKey: "shippingMethodId",
    label: columns.shippingMethod[0],
    group: "logistics",
    dataType: "reference",
    operators: ["equals"],
    standardVisible: true,
    requiresPermissions: readRequirements,
  },
];

export const dispatchListTable = {
  id: dispatchListTableId,
  viewKey: dispatchListStudioKey,
  module: "logistics",
  entity,
  label: title,
  adapterId: dispatchListTableId,
  permission: logisticsRead,
  writePermission: "logistics.write",
  schemaVersion: 1,
  columns: tableColumns,
  filters,
  sorts: [],
  pagination: { mode: "server", pageSize: 25, maxPageSize: 50 },
  rowSelection: "multiple",
  actions: [],
  features: {
    pinning: true,
    densities: studioTableDensities,
    multipleSort: false,
    exports: [],
  },
  standardLayout: {
    tableId: dispatchListTableId,
    schemaVersion: 1,
    columns: tableColumns.map(({ id, defaultVisible, defaultWidth }) => ({
      id,
      visible: defaultVisible,
      width: defaultWidth,
    })),
    sorting: [],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;

export const dispatchQuickComponentIds = {
  reasons: "logistics.dispatch.reasons",
  positions: "logistics.dispatch.positions",
} as const;

const fields: readonly StudioField[] = (
  [
    "customerName",
    "status",
    "deliveryDate",
    "shippingMethod",
    "shipmentState",
  ] as const
).map((binding) => ({
  id: "logistics.dispatch." + binding,
  module: "logistics",
  entity,
  binding,
  label: columns[binding][0],
  category,
  sample: columns[binding][2],
  dataType: "string",
  control: "text",
  defaultSpan: 4,
  allowedSpans: [4, 6, 8, 12],
  requiredIn: [],
  readOnlyIn: modes,
  modes,
  readPermission: salesRead,
  writePermission: null,
  introducedIn: 1,
  status: "active",
}));

const componentLabels = {
  reasons: text("Sperrgründe und Bearbeitung", "Blockers and progress"),
  positions: text("Lieferpositionen", "Delivery positions"),
} satisfies Record<keyof typeof dispatchQuickComponentIds, StudioText>;

const components = Object.entries(dispatchQuickComponentIds).map(
  ([key, id]) =>
    ({
      id,
      label: componentLabels[key as keyof typeof componentLabels],
      description: componentLabels[key as keyof typeof componentLabels],
      category: key === "reasons" ? "status" : "table",
      entities: [entity],
      views: [dispatchQuickStudioKey],
      modes,
      permission: salesRead,
      minSpan: 12,
      defaultSpan: 12,
      properties: {},
      repeatable: false,
      dataNeeds: ["logistics.dispatch.record"],
      state: "none",
      preview: "synthetic",
      version: 1,
    }) satisfies StudioComplexComponent,
);

export function dispatchQuickStandardLayout(
  locale: keyof StudioText,
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "dispatch-tabs",
        kind: "tabs",
        span: 12,
        children: [
          {
            id: "dispatch-overview",
            kind: "tab",
            title: text("Übersicht", "Overview")[locale],
            span: 12,
            isDefault: true,
            children: [
              {
                id: "dispatch-overview-content",
                kind: "tabContent",
                span: 12,
                children: [
                  ...fields.map(({ binding, id }) => ({
                    id: "field-" + binding,
                    kind: "field" as const,
                    fieldId: id,
                    span: 4 as const,
                  })),
                  ...components.map(({ id }, index) => ({
                    id: "dispatch-panel-" + index,
                    kind: "registered" as const,
                    componentId: id,
                    span: 12 as const,
                  })),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

export const dispatchQuickStudioView = {
  module: "logistics",
  entity,
  modes,
  key: dispatchQuickStudioKey,
  label: text("Versand-Schnellansicht", "Dispatch quick view"),
  layoutTypes: ["tabs"],
  fields,
  complexComponents: components,
  previewContexts: [
    { id: "synthetic-dispatch-order", label: title, mode: "view", values: {} },
  ],
  standardLayout: dispatchQuickStandardLayout("en"),
} satisfies StudioView;
