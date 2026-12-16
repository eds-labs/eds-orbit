import { salesDispatchStatusComponent } from "./sales-dispatch.ts";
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
  studioTableDirections,
  type StudioTableColumn,
  type StudioTableDefinition,
  type StudioTableRenderer,
} from "./table.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const entity = "order-confirmation";
const read = "sales.read";
const identity = text("Belegdaten", "Document details");
const modes = ["view"] as const;

export const salesOrderConfirmationStudioKey =
  "sales.order.confirmation.detail";
export const salesOrderConfirmationTableId = "sales.order.confirmations";

export const salesOrderConfirmationFields = {
  number: "sales.order.confirmation.number",
  orderReference: "sales.order.confirmation.orderReference",
  orderRevision: "sales.order.confirmation.orderRevision",
  issuedAt: "sales.order.confirmation.issuedAt",
  currency: "sales.order.confirmation.currency",
} as const;

export const salesOrderConfirmationComponents = {
  parties: "sales.order.confirmation.parties",
  terms: "sales.order.confirmation.terms",
  positions: "sales.order.confirmation.positions",
  totals: "sales.order.confirmation.totals",
  dispatchStatus: "sales.order.confirmation.dispatch-status",
} as const;

const fieldMetadata = {
  number: [text("Bestätigungsnummer", "Confirmation number"), "AB-2026-001042"],
  orderReference: [text("Auftrag", "Order"), "AU-2026-1042"],
  orderRevision: [text("Auftragsrevision", "Order revision"), "2"],
  issuedAt: [text("Ausgestellt am", "Issued on"), "2026-12-03"],
  currency: [text("Währung", "Currency"), "EUR"],
} as const;

type Field = keyof typeof fieldMetadata;
const fields: readonly StudioField[] = (
  Object.keys(fieldMetadata) as Field[]
).map((binding) => {
  const [label, sample] = fieldMetadata[binding];
  return {
    id: salesOrderConfirmationFields[binding],
    module: "sales",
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

const componentMetadata = {
  parties: text("Aussteller und Empfänger", "Issuer and recipient"),
  terms: text("Zahlungs- und Lieferkonditionen", "Payment and delivery terms"),
  positions: text("Bestätigte Positionen", "Confirmed line items"),
  totals: text("Bestätigte Beträge", "Confirmed totals"),
} as const;

type Component = keyof typeof componentMetadata;
const components: readonly StudioComplexComponent[] = [
  ...(Object.keys(componentMetadata) as Component[]).map(
    (key): StudioComplexComponent => ({
      id: salesOrderConfirmationComponents[key],
      label: componentMetadata[key],
      category: key === "positions" ? "table" : "information",
      entities: [entity],
      views: [salesOrderConfirmationStudioKey],
      modes,
      permission: read,
      minSpan: key === "positions" ? 12 : 6,
      defaultSpan: 12,
      properties: {},
      repeatable: false,
      dataNeeds: ["sales.order.confirmation.archive"],
      state: "none",
      preview: "synthetic",
      version: 1,
    }),
  ),
  salesDispatchStatusComponent(
    salesOrderConfirmationComponents.dispatchStatus,
    entity,
    [salesOrderConfirmationStudioKey],
  ),
];

export function salesOrderConfirmationStandardLayout(
  _locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "form",
    nodes: [
      ...fields.map((field) => ({
        id: `field-${field.binding}`,
        kind: "field" as const,
        fieldId: field.id,
        span: field.defaultSpan,
      })),
      ...components.map((component) => ({
        id: `panel-${component.id.split(".").at(-1)}`,
        kind: "registered" as const,
        componentId: component.id,
        span: component.defaultSpan,
      })),
    ],
  };
}

export const salesOrderConfirmationStudioView = {
  key: salesOrderConfirmationStudioKey,
  module: "sales",
  entity,
  label: text("Auftragsbestätigung", "Order confirmation"),
  modes,
  fields,
  complexComponents: components,
  layoutTypes: ["form"],
  standardLayout: salesOrderConfirmationStandardLayout("en"),
  previewContexts: [
    {
      id: "synthetic-order-confirmation",
      label: text("Archivierte Bestätigung", "Archived confirmation"),
      mode: "view",
      values: {},
    },
  ],
} satisfies StudioView;

export const salesOrderConfirmationColumns = [
  "number",
  "orderRevision",
  "issuedAt",
] as const;

const columnMetadata = {
  number: [fieldMetadata.number[0], "reference", fieldMetadata.number[1], 190],
  orderRevision: [fieldMetadata.orderRevision[0], "integer", 2, 135],
  issuedAt: [fieldMetadata.issuedAt[0], "date", fieldMetadata.issuedAt[1], 180],
} satisfies Record<
  (typeof salesOrderConfirmationColumns)[number],
  [StudioText, StudioTableRenderer, string | number, number]
>;

const columns: StudioTableColumn[] = salesOrderConfirmationColumns.map(
  (id, defaultPosition) => {
    const [label, renderer, sample, defaultWidth] = columnMetadata[id];
    return {
      id,
      tableId: salesOrderConfirmationTableId,
      label,
      description: label,
      category: identity,
      dataType: renderer,
      renderer,
      sample,
      defaultWidth,
      minWidth: 80,
      maxWidth: 600,
      defaultPosition,
      defaultVisible: true,
      protected: id === "number",
      sortable: true,
      filterable: id === "number",
      fixable: true,
      exportable: false,
      formats: renderer === "date" ? ["default", "short", "long"] : ["default"],
      introducedIn: 1,
      status: "active",
    };
  },
);

export const salesOrderConfirmationTable = {
  id: salesOrderConfirmationTableId,
  viewKey: salesOrderConfirmationTableId,
  module: "sales",
  entity,
  label: text("Auftragsbestätigungen", "Order confirmations"),
  adapterId: salesOrderConfirmationTableId,
  permission: read,
  writePermission: "sales.write",
  schemaVersion: 1,
  columns,
  filters: [
    {
      id: "q",
      label: text("Bestätigungsnummer", "Confirmation number"),
      group: "search",
      queryKey: "q",
      dataType: "text",
      operators: ["contains"],
      maxLength: 100,
      standardVisible: true,
    },
  ],
  sorts: salesOrderConfirmationColumns.map((id) => ({
    id,
    queryKey: id,
    label: columnMetadata[id][0],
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
    tableId: salesOrderConfirmationTableId,
    schemaVersion: 1,
    columns: columns.map(({ id, defaultVisible, defaultWidth }) => ({
      id,
      visible: defaultVisible,
      width: defaultWidth,
    })),
    sorting: [{ id: "orderRevision", direction: "desc" }],
    filters: [{ id: "q", visible: true }],
    options: { ...studioTableDefaultOptions, density: "compact" },
  },
} satisfies StudioTableDefinition;
