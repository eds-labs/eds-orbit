import {
  salesCockpitKinds,
  salesCockpitSorts,
  salesCockpitTeams,
} from "../../schemas/src/sales-cockpit.ts";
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
const title = text("Verkaufscockpit", "Sales cockpit");
const work = text("Aufgaben", "Tasks");

export const salesCockpitTableId = "sales.cockpit";
export const salesCockpitStudioKey = "sales.cockpit.list";
export const salesCockpitColumns = [
  "priority",
  "reference",
  "kind",
  "cause",
  "owner",
  "due",
  "action",
] as const;
export type SalesCockpitColumn = (typeof salesCockpitColumns)[number];

const metadata = {
  priority: [text("Priorität", "Priority"), "status", "High", 82],
  reference: [text("Vorgang", "Record"), "reference", "AU-2026-1042", 172],
  kind: [text("Aufgabe", "Task"), "text", "Stock available", 172],
  cause: [text("Ursache", "Reason"), "multiline", "Parts in stock", 178],
  owner: [text("Zuständigkeit", "Responsible"), "user", "Alex Sample", 106],
  due: [text("Termin", "Due date"), "date", "2026-12-14", 99],
  action: [
    text("Nächste Aktion", "Next action"),
    "actions",
    "Open allocation",
    142,
  ],
} satisfies Record<
  SalesCockpitColumn,
  [StudioText, StudioTableRenderer, string, number]
>;

const columns: StudioTableColumn[] = salesCockpitColumns.map(
  (id, defaultPosition) => {
    const [label, renderer, sample, defaultWidth] = metadata[id];
    return {
      id,
      tableId: salesCockpitTableId,
      category: work,
      label,
      description: label,
      renderer,
      dataType: renderer,
      sample,
      defaultWidth,
      minWidth: 80,
      maxWidth: 600,
      defaultPosition,
      defaultVisible: id !== "kind",
      protected: id === "reference" || id === "action",
      sortable: salesCockpitSorts.some((sort) => sort === id),
      filterable: id === "reference" || id === "kind" || id === "owner",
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
    label: text("Vorgang oder Stichwort", "Record or keyword"),
    group: "search",
    dataType: "text",
    operators: ["contains"],
    maxLength: 160,
    standardVisible: true,
  },
  {
    id: "kind",
    queryKey: "kind",
    label: metadata.kind[0],
    group: "work",
    dataType: "enum",
    values: salesCockpitKinds,
    operators: ["equals"],
    standardVisible: false,
  },
  {
    id: "team",
    queryKey: "team",
    label: text("Team", "Team"),
    group: "work",
    dataType: "enum",
    values: salesCockpitTeams,
    operators: ["equals"],
    standardVisible: false,
  },
];

export const salesCockpitTable = {
  id: salesCockpitTableId,
  viewKey: salesCockpitStudioKey,
  module: "sales",
  entity: "cockpit",
  label: title,
  adapterId: salesCockpitTableId,
  permission: "sales.read",
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: salesCockpitSorts.map((id) => ({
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
    tableId: salesCockpitTableId,
    schemaVersion: 1,
    columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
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
