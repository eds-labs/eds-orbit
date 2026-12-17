import {
  salesBacklogCauses,
  salesBacklogGroupings,
  salesBacklogSorts,
} from "../../schemas/src/sales-backlog.ts";
import type { StudioText } from "./layout.ts";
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
const title = text("Rückstände", "Backlog");
const identity = text("Quellen", "Sources");
const stock = text("Mengen", "Quantities");
const resolution = text("Klärung", "Resolution");

export const salesBacklogTableId = "sales.backlog";
export const salesBacklogStudioKey = "sales.backlog.list";

export type SalesBacklogSort = (typeof salesBacklogSorts)[number];
export const salesBacklogColumns = [
  "order",
  "article",
  "need",
  "open",
  "reserved",
  "available",
  "promisedOn",
  "priority",
  "cause",
  "owner",
  "action",
] as const;
export type SalesBacklogColumn = (typeof salesBacklogColumns)[number];

const columnOrder = [
  "order",
  "article",
  "need",
  "open",
  "reserved",
  "available",
  "action",
  "promisedOn",
  "priority",
  "cause",
  "owner",
] as const satisfies readonly SalesBacklogColumn[];

const metadata = {
  order: [text("Auftrag", "Order"), identity, "reference", "AU-2026-1042", 140],
  article: [
    text("Artikel / Position", "Item / position"),
    identity,
    "text",
    "A-30042 · Steckschlüssel-Satz",
    200,
  ],
  need: [
    text("Noch zuzuteilen", "Unallocated"),
    stock,
    "quantity",
    "4 Stk.",
    120,
  ],
  open: [text("Offen", "Open"), stock, "quantity", "6 Stk.", 95],
  reserved: [text("Reserviert", "Reserved"), stock, "quantity", "2 Stk.", 108],
  available: [text("Verfügbar", "Available"), stock, "quantity", "3 Stk.", 105],
  promisedOn: [
    text("Zugesagt am", "Promised on"),
    identity,
    "date",
    "2026-12-14",
    120,
  ],
  priority: [
    text("Auftragsdatum", "Order date"),
    identity,
    "date",
    "2026-12-09",
    120,
  ],
  cause: [
    text("Klärgrund", "Reason"),
    resolution,
    "status",
    "stock_shortage",
    150,
  ],
  owner: [text("Zuständigkeit", "Owner"), resolution, "text", "Lager", 105],
  action: [
    text("Nächste Aktion", "Next action"),
    resolution,
    "text",
    "Bestand prüfen",
    155,
  ],
} satisfies Record<
  SalesBacklogColumn,
  [StudioText, StudioText, StudioTableRenderer, string, number]
>;

const columns: StudioTableColumn[] = salesBacklogColumns.map((id) => {
  const [label, category, renderer, sample, defaultWidth] = metadata[id];
  return {
    id,
    tableId: salesBacklogTableId,
    category,
    label,
    description: label,
    renderer,
    dataType: renderer,
    sample,
    defaultWidth,
    minWidth: 80,
    maxWidth: 600,
    defaultPosition: columnOrder.indexOf(id),
    defaultVisible: !["open", "reserved", "priority"].includes(id),
    protected: id === "order" || id === "article",
    sortable: salesBacklogSorts.some((sort) => sort === id),
    filterable: id === "order" || id === "article" || id === "cause",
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
});

const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    queryKey: "q",
    label: text("Auftrag oder Artikel", "Order or item"),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    maxLength: 160,
    standardVisible: true,
  },
  {
    id: "cause",
    queryKey: "cause",
    label: text("Klärgrund", "Reason"),
    group: "lifecycle",
    dataType: "enum",
    values: salesBacklogCauses,
    operators: ["equals"],
    standardVisible: true,
  },
  {
    id: "groupBy",
    queryKey: "groupBy",
    label: text("Gruppierung", "Grouping"),
    group: "structure",
    dataType: "enum",
    values: salesBacklogGroupings,
    operators: ["equals"],
    standardVisible: true,
  },
];

export const salesBacklogTable = {
  id: salesBacklogTableId,
  viewKey: salesBacklogStudioKey,
  module: "sales",
  entity: "backlog",
  label: title,
  adapterId: salesBacklogTableId,
  permission: "sales.read",
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: salesBacklogSorts.map((id) => ({
    id,
    queryKey: id,
    label: metadata[id][0],
    directions: studioTableDirections,
  })),
  pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
  rowSelection: "multiple",
  actions: [],
  features: {
    pinning: true,
    densities: studioTableDensities,
    multipleSort: false,
    exports: [],
  },
  standardLayout: {
    tableId: salesBacklogTableId,
    schemaVersion: 1,
    columns: columns
      .toSorted((left, right) => left.defaultPosition - right.defaultPosition)
      .map(({ id, defaultVisible, defaultWidth }) => ({
        id,
        visible: defaultVisible,
        width: defaultWidth,
      })),
    sorting: [{ id: "priority", direction: "asc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;
