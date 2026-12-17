import {
  salesOfferSorts,
  salesOfferStatuses,
} from "../../schemas/src/sales-offer-list.ts";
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
const tableId = "sales.offers";
const identity = text("Identifikation", "Identification");
const lifecycle = text("Bearbeitungsstand", "Progress");

export const salesOfferListColumns = [
  "reference",
  "customerName",
  "revision",
  "status",
  "validThrough",
  "updatedAt",
] as const;

const columnOrder = [
  "reference",
  "customerName",
  "status",
  "validThrough",
  "revision",
  "updatedAt",
] as const;

const columnDetails = {
  reference: [
    text("Angebot", "Offer"),
    identity,
    "reference",
    "AG-2026-1042",
    150,
  ],
  customerName: [
    text("Kunde", "Customer"),
    identity,
    "text",
    "Nordlicht Technik GmbH",
    196,
  ],
  revision: [text("Fassung", "Revision"), identity, "integer", 2, 88],
  status: [text("Status", "Status"), lifecycle, "status", "Released", 128],
  validThrough: [
    text("Gültig bis", "Valid through"),
    lifecycle,
    "date",
    "2026-12-30",
    118,
  ],
  updatedAt: [
    text("Letzte Änderung", "Last updated"),
    lifecycle,
    "date",
    "2026-12-12",
    128,
  ],
} satisfies Record<
  (typeof salesOfferListColumns)[number],
  [StudioText, StudioText, StudioTableRenderer, string | number, number]
>;

const columns: StudioTableColumn[] = salesOfferListColumns.map((id) => {
  const [label, category, renderer, sample, defaultWidth] = columnDetails[id];
  return {
    id,
    tableId,
    label,
    description: label,
    category,
    dataType: renderer,
    renderer,
    sample,
    defaultWidth,
    minWidth: 80,
    maxWidth: 600,
    defaultPosition: columnOrder.indexOf(id),
    defaultVisible: true,
    protected: id === "reference",
    sortable: salesOfferSorts.some((value) => value === id),
    filterable: id === "reference" || id === "customerName" || id === "status",
    fixable: true,
    exportable: false,
    formats:
      renderer === "date"
        ? ["default", "short", "long"]
        : renderer === "status" || renderer === "integer"
          ? ["default"]
          : ["default", "truncate", "wrap"],
    introducedIn: 1,
    status: "active",
  };
});

const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    label: text("Angebot oder Kunde", "Offer or customer"),
    group: "search",
    queryKey: "q",
    dataType: "text",
    operators: ["contains"],
    maxLength: 160,
    standardVisible: true,
  },
  {
    id: "status",
    label: columnDetails.status[0],
    group: "lifecycle",
    queryKey: "status",
    dataType: "enum",
    values: salesOfferStatuses,
    operators: ["equals"],
    standardVisible: true,
  },
];

export const salesOfferListTable = {
  id: tableId,
  viewKey: "sales.offer.list",
  module: "sales",
  entity: "offer",
  label: text("Angebotsliste", "Offers"),
  adapterId: tableId,
  permission: "sales.read",
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: salesOfferSorts.map((id) => ({
    id,
    queryKey: id,
    label: columnDetails[id][0],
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
    tableId,
    schemaVersion: 1,
    columns: columns
      .toSorted((left, right) => left.defaultPosition - right.defaultPosition)
      .map(({ id, defaultVisible, defaultWidth }) => ({
        id,
        visible: defaultVisible,
        width: defaultWidth,
      })),
    sorting: [{ id: "updatedAt", direction: "desc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;
