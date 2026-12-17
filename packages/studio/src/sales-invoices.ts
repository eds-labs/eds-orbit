import {
  salesDispatchStatusComponent,
  salesDispatchStatusNode,
} from "./sales-dispatch.ts";
import {
  salesInvoiceDocumentStatuses,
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
const salesWrite = "sales.write";
const issueModes = ["view"] as const;
const draftModes = ["edit", "create"] as const;
const modes = [...issueModes, ...draftModes] as const;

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
  "documentStatus",
  "serviceProofReferences",
] as const;
export type SalesInvoiceColumn = (typeof salesInvoiceColumns)[number];

const metadata = {
  reference: [text("Rechnung", "Invoice"), "reference", "INV-2026-001042", 160],
  issuedOn: [text("Ausgestellt am", "Issued on"), "date", "2026-12-03", 112],
  customerName: [
    text("Kunde", "Customer"),
    "text",
    "Nordlicht Technik GmbH",
    185,
  ],
  total: [text("Gesamtbetrag", "Total"), "currency", "1190.00 EUR", 118],
  sourceStatus: [text("Herkunft", "Source status"), "status", "Checked", 125],
  documentStatus: [
    text("Belegstatus", "Document status"),
    "status",
    "Draft",
    114,
  ],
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
  serviceProofReferences: [
    text("Leistungsnachweise", "Service proofs"),
    "reference",
    "SVC-00000000-0000-4000-8000-000000000021",
    220,
  ],
} satisfies Record<
  SalesInvoiceColumn,
  [StudioText, StudioTableRenderer, string, number]
>;

const standardVisibleColumns: readonly SalesInvoiceColumn[] = [
  "reference",
  "customerName",
  "documentStatus",
  "issuedOn",
  "total",
  "sourceStatus",
];
const columnOrder = [
  ...standardVisibleColumns,
  "orderReferences",
  "deliveryReferences",
  "serviceProofReferences",
];

const columns: StudioTableColumn[] = salesInvoiceColumns.map((id) => {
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
    defaultPosition: columnOrder.indexOf(id),
    defaultVisible: standardVisibleColumns.includes(id),
    protected: id === "reference",
    sortable: salesInvoiceListSorts.some((sort) => sort === id),
    filterable:
      id !== "issuedOn" && id !== "total" && id !== "serviceProofReferences",
    fixable: true,
    exportable: false,
    formats:
      renderer === "date"
        ? ["default", "short", "long"]
        : renderer === "reference"
          ? ["default", "truncate", "wrap"]
          : ["default"],
    introducedIn:
      id === "serviceProofReferences" ? 3 : id === "documentStatus" ? 2 : 1,
    status: "active",
  };
});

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
  {
    id: "documentStatus",
    queryKey: "documentStatus",
    label: text("Belegstatus", "Document status"),
    group: "lifecycle",
    dataType: "enum",
    values: salesInvoiceDocumentStatuses,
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
    columns: columns
      .toSorted((left, right) => left.defaultPosition - right.defaultPosition)
      .map(({ id, defaultVisible, defaultWidth }) => ({
        id,
        visible: defaultVisible,
        width: defaultWidth,
        ...(id === "serviceProofReferences" ? { format: "wrap" } : {}),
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
  documentStatus: "sales.invoice.documentStatus",
  accountingStatus: "sales.invoice.accountingStatus",
} as const;

const recordFields = {
  issuedOn: [metadata.issuedOn[0], metadata.issuedOn[2], issueModes],
  customerName: [metadata.customerName[0], metadata.customerName[2], modes],
  total: [metadata.total[0], metadata.total[2], modes],
  documentStatus: [metadata.documentStatus[0], "Issued", issueModes],
  accountingStatus: [
    text("Buchungsstatus", "Accounting status"),
    "Posted to Finance",
    issueModes,
  ],
} as const;

const fields: readonly StudioField[] = (
  Object.keys(recordFields) as Array<keyof typeof recordFields>
).map((binding) => {
  const [label, sample, fieldModes] = recordFields[binding];
  return {
    id: salesInvoiceFieldIds[binding],
    module: "sales",
    entity: "invoice",
    binding,
    label,
    category,
    sample,
    dataType: "string",
    control: "text",
    defaultSpan: 6,
    allowedSpans: [4, 6, 8, 12],
    requiredIn: [],
    readOnlyIn: fieldModes,
    modes: fieldModes,
    readPermission: salesRead,
    writePermission: null,
    introducedIn: 1,
    status: "active",
  };
});

export const salesInvoiceComponentIds = {
  overview: "sales.invoice.overview",
  positions: "sales.invoice.positions",
  allocations: "sales.invoice.allocations",
  advanceApplication: "sales.invoice.advance-application",
  settlement: "sales.invoice.settlement",
  corrections: "sales.invoice.corrections",
  refunds: "sales.invoice.refunds",
  dispatchStatus: "sales.invoice.dispatch-status",
  xrechnungStatus: "sales.invoice.xrechnung-status",
  draftPositions: "sales.invoice.draft-positions",
  draftSources: "sales.invoice.draft-sources",
  milestoneBilling: "sales.invoice.milestone-billing",
} as const;

const sections = {
  overview: text("Übersicht", "Overview"),
  positions: text("Positionen", "Line items"),
  allocations: text("Zuordnungen", "Source allocations"),
};
const sectionIds = ["overview", "positions", "allocations"] as const;
type Section = (typeof sectionIds)[number];

const components: readonly StudioComplexComponent[] = [
  ...sectionIds.map((section): StudioComplexComponent => ({
    id: salesInvoiceComponentIds[section],
    label: sections[section],
    category: section === "overview" ? "information" : "table",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: section === "overview" ? modes : issueModes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.record"],
    state: "none",
    preview: "synthetic",
    version: 1,
  })),
  {
    id: salesInvoiceComponentIds.advanceApplication,
    label: text("Anzahlungsverrechnung", "Advance application"),
    description: text(
      "Gesamtleistung, verrechnete Anzahlung, Restbetrag und zugehörige Anzahlungsbelege.",
      "Full service, applied advance, invoice remainder and the related advance receipts.",
    ),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.advanceApplication"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  {
    id: salesInvoiceComponentIds.settlement,
    label: text("Zahlungen", "Payments"),
    description: text(
      "Offener Betrag und Zahlungshistorie dieser Rechnung in ihrer Währung.",
      "Open amount and payment history for this invoice in its currency.",
    ),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: issueModes,
    permission: "finance.read",
    license: "module:finance",
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.settlement"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  {
    id: salesInvoiceComponentIds.corrections,
    label: text("Korrekturen", "Corrections"),
    description: text(
      "Wirksame Rechnungskorrekturen und zugehörige Kundenguthaben.",
      "Effective invoice corrections and related customer credits.",
    ),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: issueModes,
    permission: "finance.read",
    license: "module:finance",
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.corrections"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  {
    id: salesInvoiceComponentIds.refunds,
    label: text("Rückerstattungen", "Refunds"),
    description: text(
      "Erstattungsstatus der Kundenguthaben zu dieser Rechnung.",
      "Refund status for this invoice's customer credits.",
    ),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: issueModes,
    permission: "finance.read",
    license: "module:finance",
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.refunds"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  salesDispatchStatusComponent(
    salesInvoiceComponentIds.dispatchStatus,
    "invoice",
    [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
  ),
  {
    id: salesInvoiceComponentIds.xrechnungStatus,
    label: text("XRechnung-Prüfstatus", "XRechnung validation status"),
    description: text(
      "Zeigt Format und Validierungsstatus der Rechnung und freigegebener Korrekturen.",
      "Displays the format and validation status of the invoice and authorized corrections.",
    ),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: issueModes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.xrechnung.status"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  {
    id: salesInvoiceComponentIds.draftSources,
    label: text("Quelllieferungen", "Source deliveries"),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: draftModes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.draft"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  {
    id: salesInvoiceComponentIds.milestoneBilling,
    label: text("Meilensteinabrechnung", "Milestone billing"),
    description: text(
      "Zeigt die autorisierte Meilensteinabnahme als Rechnungsquelle.",
      "Displays authorized milestone acceptance as the invoice source.",
    ),
    category: "information",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: draftModes,
    permission: salesRead,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.milestoneBilling"],
    state: "none",
    preview: "synthetic",
    version: 1,
  },
  {
    id: salesInvoiceComponentIds.draftPositions,
    label: text("Abrechenbare Positionen", "Billable positions"),
    category: "table",
    entities: ["invoice"],
    views: [salesInvoiceQuickStudioKey, salesInvoiceDetailStudioKey],
    modes: draftModes,
    permission: salesWrite,
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.invoice.draft"],
    state: "shared",
    preview: "synthetic",
    version: 1,
  },
];

function sectionContent(section: Section, draft: boolean): StudioNode[] {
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
    ...(section === "overview" && !draft
      ? [
          salesDispatchStatusNode(salesInvoiceComponentIds.dispatchStatus),
          {
            id: "panel-xrechnung-status",
            kind: "registered",
            componentId: salesInvoiceComponentIds.xrechnungStatus,
            span: 12,
          } satisfies StudioNode,
          {
            id: "panel-settlement",
            kind: "registered",
            componentId: salesInvoiceComponentIds.settlement,
            span: 12,
          } satisfies StudioNode,
          {
            id: "panel-corrections",
            kind: "registered",
            componentId: salesInvoiceComponentIds.corrections,
            span: 12,
          } satisfies StudioNode,
          {
            id: "panel-refunds",
            kind: "registered",
            componentId: salesInvoiceComponentIds.refunds,
            span: 12,
          } satisfies StudioNode,
        ]
      : []),
    ...(section === "positions"
      ? [
          {
            id: "panel-draft-sources",
            kind: "registered",
            componentId: salesInvoiceComponentIds.draftSources,
            span: 12,
          } satisfies StudioNode,
          {
            id: "panel-draft-positions",
            kind: "registered",
            componentId: salesInvoiceComponentIds.draftPositions,
            span: 12,
          } satisfies StudioNode,
        ]
      : []),

    ...(draft && section === "positions"
      ? [
          {
            id: "panel-milestone-billing",
            kind: "registered",
            componentId: salesInvoiceComponentIds.milestoneBilling,
            span: 12,
          } satisfies StudioNode,
        ]
      : []),
    ...(section === (draft ? "positions" : "overview")
      ? [
          {
            id: "panel-advance-application",
            kind: "registered",
            componentId: salesInvoiceComponentIds.advanceApplication,
            span: 12,
          } satisfies StudioNode,
        ]
      : []),
  ];
}

export function salesInvoiceQuickStandardLayout(
  locale: "de" | "en",
  draft = false,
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
          isDefault: section === (draft ? "positions" : "allocations"),
          children: [
            {
              id: `${section}-content`,
              kind: "tabContent",
              span: 12,
              children: sectionContent(section, draft),
            },
          ],
        })),
      },
    ],
  };
}

export function salesInvoiceDetailStandardLayout(
  locale: "de" | "en",
  draft = false,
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
          icon:
            section === "overview"
              ? "overview"
              : section === "positions"
                ? "details"
                : "documents",
          span: 12,
          isDefault: section === (draft ? "positions" : "overview"),
          children: sectionContent(section, draft),
        })),
      },
    ],
  };
}

export const salesInvoiceQuickDraftStandardLayout = (locale: "de" | "en") =>
  salesInvoiceQuickStandardLayout(locale, true);

export const salesInvoiceDetailDraftStandardLayout = (locale: "de" | "en") =>
  salesInvoiceDetailStandardLayout(locale, true);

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
    {
      id: "synthetic-invoice-draft",
      label: text("Beispielentwurf", "Sample draft"),
      mode: "edit",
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
