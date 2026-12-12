import {
  logisticsReturnListSortKeys,
  logisticsReturnState,
} from "../../schemas/src/logistics-return.ts";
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
const title = text("Kundenretouren", "Customer returns");
const identity = text("Retourendaten", "Return details");
const entity = "return";
const read = "logistics.read";
const modes = ["view"] as const;

export const logisticsReturnListTableId = "logistics.returns";
export const logisticsReturnListStudioKey = "logistics.return.list";
export const logisticsReturnQuickStudioKey = "logistics.return.quick";
export const logisticsReturnDetailStudioKey = "logistics.return.detail";

export const logisticsReturnColumns = [
  "reference",
  "shipmentReference",
  "state",
  "createdAt",
] as const;
export type LogisticsReturnColumn = (typeof logisticsReturnColumns)[number];

const metadata = {
  reference: [text("Retoure", "Return"), "reference", "RET-2026-0012", 170],
  shipmentReference: [
    text("Originalsendung", "Original shipment"),
    "reference",
    "SND-2026-0042",
    180,
  ],
  state: [text("Retourenstatus", "Return status"), "status", "requested", 145],
  createdAt: [
    text("Angelegt am", "Created on"),
    "dateTime",
    "2026-12-03T08:30:00.000Z",
    155,
  ],
} satisfies Record<
  LogisticsReturnColumn,
  [StudioText, StudioTableRenderer, string, number]
>;

const columns: StudioTableColumn[] = logisticsReturnColumns.map(
  (id, defaultPosition) => {
    const [label, renderer, sample, defaultWidth] = metadata[id];
    return {
      id,
      tableId: logisticsReturnListTableId,
      category: identity,
      label,
      description: label,
      renderer,
      dataType: renderer,
      sample,
      defaultWidth,
      minWidth: 80,
      maxWidth: 600,
      defaultPosition,
      defaultVisible: true,
      protected: id === "reference",
      sortable: logisticsReturnListSortKeys.some((sort) => sort === id),
      filterable: id !== "createdAt",
      fixable: true,
      exportable: false,
      formats:
        renderer === "dateTime"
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
    label: text("Retoure oder Originalsendung", "Return or original shipment"),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    maxLength: 120,
    standardVisible: true,
  },
  {
    id: "state",
    queryKey: "state",
    label: text("Retourenstatus", "Return status"),
    group: "lifecycle",
    dataType: "enum",
    values: logisticsReturnState.options,
    operators: ["equals"],
    standardVisible: true,
  },
];

export const logisticsReturnListTable = {
  id: logisticsReturnListTableId,
  viewKey: logisticsReturnListStudioKey,
  module: "logistics",
  entity,
  label: title,
  adapterId: logisticsReturnListTableId,
  permission: read,
  writePermission: "logistics.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: logisticsReturnListSortKeys.map((id) => ({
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
    tableId: logisticsReturnListTableId,
    schemaVersion: 1,
    columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
      id,
      visible: defaultVisible,
      width: defaultWidth,
    })),
    sorting: [{ id: "createdAt", direction: "desc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;

export const logisticsReturnFieldIds = {
  reference: "logistics.return.reference",
  shipmentReference: "logistics.return.shipmentReference",
  state: "logistics.return.state",
  createdAt: "logistics.return.createdAt",
  receivedAt: "logistics.return.receivedAt",
} as const;

const fields: readonly StudioField[] = (
  [...logisticsReturnColumns, "receivedAt"] as const
).map((binding) => {
  const [label, sample] =
    binding === "receivedAt"
      ? [
          text("Vollständig eingegangen am", "Received in full on"),
          "2026-12-05",
        ]
      : [metadata[binding][0], metadata[binding][2]];
  return {
    id: logisticsReturnFieldIds[binding],
    module: "logistics",
    entity,
    binding,
    label,
    category: identity,
    sample,
    dataType: "string",
    control: "text",
    defaultSpan: 6,
    allowedSpans: [4, 6, 8, 12],
    requiredIn: [],
    readOnlyIn: modes,
    modes,
    readPermission: read,
    writePermission: null,
    introducedIn: 1,
    status: "active",
  };
});

export const logisticsReturnComponentIds = {
  positions: "logistics.return.positions",
  inspection: "logistics.return.inspection",
  replacement: "logistics.return.replacement",
} as const;

const positions: StudioComplexComponent = {
  id: logisticsReturnComponentIds.positions,
  label: text("Retourenpositionen", "Return lines"),
  description: text(
    "Angeforderte und eingegangene Mengen mit ihren Originalsendungspositionen.",
    "Requested and received quantities with their original shipment lines.",
  ),
  category: "table",
  entities: [entity],
  views: [logisticsReturnQuickStudioKey, logisticsReturnDetailStudioKey],
  modes,
  permission: read,
  minSpan: 12,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  dataNeeds: ["logistics.return.record"],
  state: "none",
  preview: "synthetic",
  version: 1,
};

const inspection: StudioComplexComponent = {
  ...positions,
  id: logisticsReturnComponentIds.inspection,
  label: text("Prüfung und Disposition", "Inspection and disposition"),
  description: text(
    "Prüfmengen und gebuchte Disposition zur Retoure.",
    "Inspection quantities and booked return dispositions.",
  ),
  dataNeeds: ["logistics.return.inspection"],
};

const replacement: StudioComplexComponent = {
  ...positions,
  id: logisticsReturnComponentIds.replacement,
  label: text("Ersatzlieferungen", "Replacements"),
  description: text(
    "Freigegebene Ersatzansprüche und verknüpfte Lieferungen zu geprüften Positionen.",
    "Approved replacement claims and linked deliveries for inspected lines.",
  ),
  dataNeeds: ["logistics.return.replacement"],
};

const sections = {
  overview: text("Übersicht", "Overview"),
  positions: text("Positionen", "Line items"),
} as const;
const sectionIds = ["overview", "positions"] as const;
type Section = (typeof sectionIds)[number];

function sectionContent(section: Section): StudioNode[] {
  return section === "overview"
    ? fields.map((field) => ({
        id: `field-${field.binding}`,
        kind: "field",
        fieldId: field.id,
        span: 6,
      }))
    : [
        {
          id: "panel-positions",
          kind: "registered",
          componentId: positions.id,
          span: 12,
        },
        {
          id: "panel-inspection",
          kind: "registered",
          componentId: inspection.id,
          span: 12,
        },
        {
          id: "panel-replacement",
          kind: "registered",
          componentId: replacement.id,
          span: 12,
        },
      ];
}

export function logisticsReturnQuickStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-return-tabs",
        kind: "tabs",
        span: 12,
        children: sectionIds.map((section) => ({
          id: section,
          kind: "tab",
          title: sections[section][locale],
          span: 12,
          isDefault: section === "overview",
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

export function logisticsReturnDetailStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "return-navigation",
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
  module: "logistics",
  entity,
  modes,
  fields,
  complexComponents: [positions, inspection, replacement],
  previewContexts: [
    {
      id: "synthetic-return",
      label: text("Angemeldete Retoure", "Requested return"),
      mode: "view",
      values: {},
    },
  ],
} satisfies Omit<
  StudioView,
  "key" | "label" | "layoutTypes" | "standardLayout"
>;

export const logisticsReturnQuickStudioView = {
  ...common,
  key: logisticsReturnQuickStudioKey,
  label: text("Retouren-Schnellansicht", "Return quick view"),
  layoutTypes: ["tabs"],
  standardLayout: logisticsReturnQuickStandardLayout("en"),
} satisfies StudioView;

export const logisticsReturnDetailStudioView = {
  ...common,
  key: logisticsReturnDetailStudioKey,
  label: text("Retourenakte", "Return record"),
  layoutTypes: ["tree"],
  standardLayout: logisticsReturnDetailStandardLayout("en"),
} satisfies StudioView;
