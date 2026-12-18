import {
  salesOrderSorts,
  salesOrderStatuses,
  salesOrderWorkGroups,
} from "../../schemas/src/sales-order-list.ts";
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
const identity = text("Identifikation", "Identification");
const lifecycle = text("Bearbeitungsstand", "Progress");
const accounting = text("Abrechnung", "Billing");
const tableId = "sales.orders";

export const salesOrderListColumns = [
  "orderNumber",
  "customerName",
  "deliveryDate",
  "orderValue",
  "availability",
  "fulfillment",
  "clarification",
  "orderStatus",
  "createdAt",
  "deliveryStatus",
  "invoiceStatus",
  "paymentStatus",
  "source",
  "shippingStatus",
  "releaseStatus",
] as const;

const columnDetails = {
  orderNumber: [
    text("Auftrag", "Order"),
    identity,
    "reference",
    "ENT-2026-000001",
    176,
  ],
  customerName: [
    text("Kunde", "Customer"),
    identity,
    "text",
    "Nordlicht Technik GmbH",
    126,
  ],
  deliveryDate: [
    text("Liefertermin", "Delivery date"),
    lifecycle,
    "date",
    "2026-12-10",
    96,
  ],
  orderValue: [
    text("Nettowert", "Net value"),
    accounting,
    "currency",
    "1,260.00 EUR",
    104,
  ],
  availability: [
    text("Verfügbarkeit", "Availability"),
    lifecycle,
    "status",
    "Missing stock",
    108,
  ],
  fulfillment: [
    text("Erfüllung", "Fulfillment"),
    lifecycle,
    "composite",
    "2 / 3 lines",
    100,
  ],
  clarification: [
    text("Klärungsgrund", "Clarification"),
    lifecycle,
    "status",
    "Missing stock",
    108,
  ],
  source: [text("Quelle", "Source"), identity, "status", "Offer", 122],
  shippingStatus: [
    text("Erfasste Sendungen", "Recorded shipments"),
    lifecycle,
    "status",
    "In transit",
    138,
  ],
  createdAt: [
    text("Auftragsdatum", "Order date"),
    identity,
    "date",
    "2026-12-03",
    132,
  ],
  orderStatus: [text("Status", "Status"), lifecycle, "status", "Open", 110],
  releaseStatus: [
    text("Freigabegrundlage", "Release source"),
    lifecycle,
    "status",
    "Offer accepted",
    160,
  ],
  deliveryStatus: [
    text("Lieferung", "Delivery"),
    lifecycle,
    "status",
    "Partially delivered",
    155,
  ],
  invoiceStatus: [
    text("Rechnung", "Invoice"),
    accounting,
    "status",
    "Partly issued",
    128,
  ],
  paymentStatus: [
    text("Zahlung", "Payment"),
    accounting,
    "status",
    "Partly settled",
    128,
  ],
} satisfies Record<
  (typeof salesOrderListColumns)[number],
  [StudioText, StudioText, StudioTableRenderer, string, number]
>;

const columns: StudioTableColumn[] = salesOrderListColumns.map(
  (id, defaultPosition) => {
    const [label, category, renderer, sample, defaultWidth] = columnDetails[id];
    return {
      id,
      tableId,
      label,
      description:
        id === "orderNumber"
          ? text(
              "Entwurfsreferenz oder Auftragsnummer",
              "Draft reference or order number",
            )
          : label,
      category,
      dataType: renderer,
      renderer,
      sample,
      defaultWidth,
      minWidth: 80,
      maxWidth: 600,
      defaultPosition,
      defaultVisible:
        id !== "source" && id !== "shippingStatus" && id !== "releaseStatus",
      protected: id === "orderNumber",
      sortable: salesOrderSorts.some((value) => value === id),
      filterable:
        id === "orderStatus" || id === "orderNumber" || id === "customerName",
      fixable: true,
      exportable: false,
      formats:
        renderer === "date"
          ? ["default", "short", "long"]
          : renderer === "text" || renderer === "reference"
            ? ["default", "truncate", "wrap"]
            : ["default"],
      introducedIn: 1,
      status: "active",
      ...(id === "paymentStatus" && {
        permission: "finance.read",
        license: "module:finance",
      }),
    };
  },
);

const filters: readonly StudioTableFilter[] = [
  {
    id: "q",
    label: text("Auftrag, Kunde oder Position", "Order, customer or item"),
    group: "search",
    queryKey: "q",
    dataType: "text",
    operators: ["contains"],
    maxLength: 160,
    standardVisible: true,
  },
  {
    id: "workGroup",
    label: text("Auftragsgruppe", "Order work group"),
    group: "lifecycle",
    queryKey: "workGroup",
    dataType: "enum",
    values: salesOrderWorkGroups,
    operators: ["equals"],
    standardVisible: true,
  },
  {
    id: "orderStatus",
    label: columnDetails.orderStatus[0],
    group: "lifecycle",
    queryKey: "orderStatus",
    dataType: "enum",
    values: salesOrderStatuses,
    operators: ["equals"],
    standardVisible: true,
  },
];

export const salesOrderListTable = {
  id: tableId,
  viewKey: "sales.order.list",
  module: "sales",
  entity: "order",
  label: text("Auftragsliste", "Orders"),
  adapterId: tableId,
  permission: "sales.read",
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters,
  sorts: salesOrderSorts.map((id) => ({
    id,
    queryKey: id,
    label: columnDetails[id][0],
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
    tableId,
    schemaVersion: 1,
    columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
      id,
      visible: defaultVisible,
      width: defaultWidth,
      ...(id === "orderValue" && { align: "right" as const }),
    })),
    sorting: [{ id: "createdAt", direction: "desc" }],
    filters: filters.map(({ id, standardVisible }) => ({
      id,
      visible: standardVisible,
    })),
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;
