import type {
  StudioComplexComponent,
  StudioCondition,
  StudioField,
  StudioIcon,
  StudioLayout,
  StudioNode,
  StudioText,
  StudioView,
} from "./layout.ts";

export const salesOrderQuickStudioViewKey = "sales.order.quick";
export const salesOrderDetailStudioViewKey = "sales.order.detail";

export const salesOrderStudioFieldIds = {
  orderNumber: "sales.order.orderNumber",
  customerName: "sales.order.customerName",
  createdAt: "sales.order.createdAt",
  orderStatus: "sales.order.orderStatus",
  currency: "sales.order.currency",
} as const;

export const salesOrderStudioComponentIds = {
  overview: "sales.order.overview",
  positions: "sales.order.positions",
  documents: "sales.order.documents",
  payments: "sales.order.payments",
} as const;

export const salesOrderPaymentsAvailableId = "sales.order.paymentsAvailable";

const text = (de: string, en: string): StudioText => ({ de, en });
const general = text("Kopfdaten", "Order details");
const salesRead = "sales.read";
const modes = ["view"] as const;
const views = [salesOrderQuickStudioViewKey, salesOrderDetailStudioViewKey];
const fieldMetadata = {
  orderNumber: [text("Auftragsnummer", "Order number"), "AU-2026-1042"],
  customerName: [text("Kunde", "Customer"), "Nordlicht Technik GmbH"],
  createdAt: [text("Auftragsdatum", "Order date"), "2026-12-03"],
  orderStatus: [text("Auftragsstatus", "Order status"), "open"],
  currency: [text("Währung", "Currency"), "EUR"],
} as const;

type Field = keyof typeof fieldMetadata;
const fields: readonly StudioField[] = (
  Object.keys(fieldMetadata) as Field[]
).map((binding) => {
  const [label, sample] = fieldMetadata[binding];
  return {
    id: salesOrderStudioFieldIds[binding],
    module: "sales",
    entity: "order",
    binding,
    label,
    category: general,
    sample,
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
  };
});

const sectionMetadata = {
  overview: {
    label: text("Übersicht", "Overview"),
    icon: "overview",
    description: text(
      "Belegbezogene Adressen, Lieferangaben und Konditionen.",
      "Document-level addresses, delivery details and terms.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.header"],
  },
  positions: {
    label: text("Positionen", "Line items"),
    icon: "details",
    description: text(
      "Auftragspositionen mit reservierten, gelieferten und offenen Mengen je Position.",
      "Order lines with reserved, delivered and outstanding quantities per line.",
    ),
    category: "table",
    permission: salesRead,
    dataNeeds: ["sales.order.lines"],
  },
  documents: {
    label: text("Belege", "Documents"),
    icon: "documents",
    description: text(
      "Vorhandene Angebote, Lieferscheine und ausgestellte Verkaufsrechnungen.",
      "Existing offers, delivery notes and issued sales invoices.",
    ),
    category: "table",
    permission: salesRead,
    dataNeeds: ["sales.order.documents"],
  },
  payments: {
    label: text("Zahlungen", "Payments"),
    icon: "documents",
    description: text(
      "Berechtigter Zahlungsstatus zu verknüpften Verkaufsrechnungen.",
      "Authorized settlement status for linked sales invoices.",
    ),
    category: "table",
    permission: "finance.read",
    license: "module:finance",
    dataNeeds: ["sales.order.documents.paymentStatus"],
  },
} as const satisfies Record<
  keyof typeof salesOrderStudioComponentIds,
  Pick<
    StudioComplexComponent,
    | "label"
    | "description"
    | "category"
    | "permission"
    | "license"
    | "dataNeeds"
  > & { icon: StudioIcon }
>;

type Section = keyof typeof sectionMetadata;
const components: readonly StudioComplexComponent[] = (
  Object.keys(sectionMetadata) as Section[]
).map((key) => {
  const { icon: _icon, ...metadata } = sectionMetadata[key];
  return {
    ...metadata,
    id: salesOrderStudioComponentIds[key],
    entities: ["order"],
    views,
    modes,
    minSpan: 8,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    state: "none",
    preview: "synthetic",
    version: 1,
  };
});

const paymentAvailable: StudioCondition = {
  op: "eq",
  sourceId: salesOrderPaymentsAvailableId,
  value: true,
};

function sectionRule(section: Section) {
  return section === "payments" ? { rule: paymentAvailable } : {};
}

function sectionContent(section: Section): StudioNode[] {
  const component: StudioNode = {
    id: `panel-${section}`,
    kind: "registered",
    componentId: salesOrderStudioComponentIds[section],
    span: 12,
    ...sectionRule(section),
  };
  if (section !== "overview") return [component];
  return [
    ...fields
      .filter(({ binding }) => binding !== "orderNumber")
      .map(({ binding, id }): StudioNode => ({
        id: `field-${binding}`,
        kind: "field",
        fieldId: id,
        span: 6,
      })),
    component,
  ];
}

const quickSections: readonly Section[] = [
  "positions",
  "documents",
  "overview",
  "payments",
];

export function salesOrderQuickStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-order-tabs",
        kind: "tabs",
        span: 12,
        children: quickSections.map((section) => ({
          id: section,
          kind: "tab",
          title: sectionMetadata[section].label[locale],
          span: 12,
          ...(section === "positions" && { isDefault: true }),
          ...sectionRule(section),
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

const detailSections: readonly Section[] = [
  "overview",
  "positions",
  "documents",
  "payments",
];

export function salesOrderDetailStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "order-navigation",
        kind: "navigation",
        span: 12,
        children: detailSections.map((section) => ({
          id: section,
          kind: "navItem",
          title: sectionMetadata[section].label[locale],
          icon: sectionMetadata[section].icon,
          span: 12,
          ...(section === "positions" && { isDefault: true }),
          ...sectionRule(section),
          children: sectionContent(section),
        })),
      },
    ],
  };
}

const common = {
  module: "sales",
  entity: "order",
  modes,
  fields,
  complexComponents: components,
  conditionSources: [
    {
      id: salesOrderPaymentsAvailableId,
      type: "boolean",
      label: text("Zahlungsstatus verfügbar", "Settlement status available"),
    },
  ],
  previewContexts: [
    {
      id: "synthetic-order-without-settlement",
      label: text("Ohne Zahlungsstatus", "Without settlement status"),
      mode: "view",
      values: { [salesOrderPaymentsAvailableId]: false },
    },
    {
      id: "synthetic-order-with-settlement",
      label: text("Mit Zahlungsstatus", "With settlement status"),
      mode: "view",
      values: { [salesOrderPaymentsAvailableId]: true },
    },
  ],
} satisfies Omit<StudioView, "key" | "label" | "standardLayout">;

export const salesOrderQuickStudioView = {
  ...common,
  key: salesOrderQuickStudioViewKey,
  label: text("Auftrag – Schnellansicht", "Order – Quick view"),
  layoutTypes: ["tabs", "form"],
  standardLayout: salesOrderQuickStandardLayout("en"),
} satisfies StudioView;

export const salesOrderDetailStudioView = {
  ...common,
  key: salesOrderDetailStudioViewKey,
  label: text("Auftrag – Auftragsakte", "Order – Full record"),
  layoutTypes: ["tree", "hybrid", "tabs", "form"],
  standardLayout: salesOrderDetailStandardLayout("en"),
} satisfies StudioView;
