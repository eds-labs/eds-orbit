import { studioFieldVisible, walkStudioNodes } from "./layout.ts";
import type {
  StudioComplexComponent,
  StudioCondition,
  StudioField,
  StudioIcon,
  StudioLayout,
  StudioMode,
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
  promisedDeliveryOn: "sales.order.promisedDeliveryOn",
  orderStatus: "sales.order.orderStatus",
  currency: "sales.order.currency",
  netValue: "sales.order.netValue",
  availability: "sales.order.availability",
  shippingStatus: "sales.order.shippingStatus",
  releaseStatus: "sales.order.releaseStatus",
  releaseRevision: "sales.order.releaseRevision",
  releasedAt: "sales.order.releasedAt",
  representativeReference: "sales.order.representativeReference",
} as const;

export const salesOrderStudioComponentIds = {
  overview: "sales.order.overview",
  workspaceSummary: "sales.order.workspace-summary",
  positions: "sales.order.positions",
  serviceProofs: "sales.order.service-proofs",
  milestoneBilling: "sales.order.milestone-billing",
  documents: "sales.order.documents",
  deliveryShipping: "sales.order.delivery-shipping",
  documentFlow: "sales.order.document-flow",
  documentFlowSources: "sales.order.document-flow-sources",
  replacements: "sales.order.replacements",
  payments: "sales.order.payments",
  advance: "sales.order.advance",
  processStatus: "sales.order.process-status",
  revisionHistory: "sales.order.revision-history",
  reservations: "sales.order.reservations",
  fulfillmentReferences: "sales.order.fulfillment-references",
} as const;

export const salesOrderDraftStudioFieldIds = {
  customerId: "sales.order.customerId",
  currency: salesOrderStudioFieldIds.currency,
} as const;

export const salesOrderDraftAddressEditorId = "sales.order.draft-address";
export const salesOrderDraftCommercialTermsId = "sales.order.draft-commercial-terms";
export const salesOrderDraftLineEditorId = "sales.order.line-editor";
export const salesOrderDraftTotalsId = "sales.order.totals";

export const salesOrderPaymentsAvailableId = "sales.order.paymentsAvailable";

const text = (de: string, en: string): StudioText => ({ de, en });
const general = text("Kopfdaten", "Order details");
const salesRead = "sales.read";
const salesWrite = "sales.write";
const modes = ["view"] as const;
const draftModes = ["create", "edit"] as const;
const detailModes = [...modes, ...draftModes] as const;
const quickModes = ["view", "edit"] as const;
type DraftMode = Extract<StudioMode, "create" | "edit">;
const views = [salesOrderQuickStudioViewKey, salesOrderDetailStudioViewKey];
const fieldMetadata = {
  orderNumber: [text("Auftragsnummer", "Order number"), "AU-2026-1042"],
  customerName: [text("Kunde", "Customer"), "Nordlicht Technik GmbH"],
  createdAt: [text("Auftragsdatum", "Order date"), "2026-12-03"],
  promisedDeliveryOn: [
    text("Zugesagter Liefertermin", "Promised delivery date"),
    "2026-12-10",
  ],
  orderStatus: [text("Auftragsstatus", "Order status"), "open"],
  currency: [text("Währung", "Currency"), "EUR"],
  netValue: [text("Auftragswert netto", "Net order value"), "1,260.00 EUR"],
  availability: [text("Verfügbarkeit", "Availability"), "Missing stock"],
  shippingStatus: [text("Transport", "Transport"), "In transit"],
  releaseStatus: [text("Freigabestand", "Release status"), "Released"],
  releaseRevision: [text("Freigaberevision", "Release revision"), "2"],
  releasedAt: [text("Freigegeben am", "Released on"), "2026-12-03"],
} as const;

type Field = keyof typeof fieldMetadata;
const fieldVersions: Partial<Record<Field, number>> = {
  releaseStatus: 2,
  releaseRevision: 2,
  releasedAt: 2,
  promisedDeliveryOn: 3,
  netValue: 5,
  availability: 5,
  shippingStatus: 5,
};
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
    ...(binding === "orderNumber" && {
      description: text(
        "Entwurfsreferenz oder Auftragsnummer",
        "Draft reference or order number",
      ),
    }),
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
    introducedIn: fieldVersions[binding] ?? 1,
    status: "active",
  };
});

const representativeField = {
  id: salesOrderStudioFieldIds.representativeReference,
  module: "sales",
  entity: "order",
  binding: "representativeReference",
  label: text("Vertreterreferenz", "Representative reference"),
  category: general,
  sample: "Nordlicht Vertrieb",
  dataType: "reference",
  control: "reference",
  defaultSpan: 6,
  allowedSpans: [4, 6, 8, 12],
  requiredIn: [],
  readOnlyIn: modes,
  modes,
  readPermission: "representatives.read",
  writePermission: null,
  introducedIn: 4,
  status: "active",
} satisfies StudioField;

const draftCustomerField = {
  id: salesOrderDraftStudioFieldIds.customerId,
  module: "sales",
  entity: "order",
  binding: "customerId",
  label: text("Kunde", "Customer"),
  description: text(
    "Aktive Kunden nach Kundennummer, Name oder Ort suchen und auswählen.",
    "Find and select active customers by customer number, name or city.",
  ),
  category: general,
  sample: "Nordlicht Technik GmbH",
  dataType: "reference",
  control: "reference",
  defaultSpan: 6,
  allowedSpans: [4, 6, 8, 12],
  requiredIn: [],
  readOnlyIn: [],
  modes: draftModes,
  readPermission: salesRead,
  writePermission: salesWrite,
  introducedIn: 2,
  status: "active",
} satisfies StudioField;

const detailFields: readonly StudioField[] = [
  ...fields.map((field): StudioField =>
    field.id === salesOrderDraftStudioFieldIds.currency
      ? {
          ...field,
          dataType: "enum",
          control: "select",
          modes: detailModes,
          writePermission: salesWrite,
        }
      : field.id === salesOrderStudioFieldIds.promisedDeliveryOn
        ? {
            ...field,
            modes: detailModes,
            writePermission: salesWrite,
          }
        : field,
  ),
  representativeField,
  draftCustomerField,
];

const quickFields: readonly StudioField[] = detailFields.map((field) => ({
  ...field,
  modes: field.modes.filter((mode) => mode !== "create"),
}));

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
  workspaceSummary: {
    label: text("Adressen und Konditionen", "Addresses and terms"),
    icon: "overview",
    description: text(
      "Kompakte Adress- und Konditionsübersicht neben den Auftragspositionen.",
      "A compact view of recorded addresses and terms alongside the order lines.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.header"],
  },
  positions: {
    label: text("Positionen", "Line items"),
    icon: "details",
    description: text(
      "Auftragspositionen mit eingefrorener Verkaufseinheit, exaktem Faktor und Basismenge sowie reservierten, gelieferten, erbrachten und offenen Verkaufsmengen.",
      "Order lines with frozen sales unit, exact factor and base quantity, plus reserved, delivered, performed and outstanding sales quantities.",
    ),
    category: "table",
    permission: salesRead,
    dataNeeds: ["sales.order.lines"],
  },
  serviceProofs: {
    label: text("Leistungsnachweise", "Service proofs"),
    icon: "documents",
    description: text(
      "Erbrachte Leistungen mit Menge, Einheit, Datum, Auftragsrevision und Abrechnungsstand.",
      "Performed services with quantity, unit, date, order revision and invoicing status.",
    ),
    category: "table",
    permission: salesRead,
    dataNeeds: ["sales.order.serviceProofs"],
  },
  milestoneBilling: {
    label: text("Meilensteinabrechnung", "Milestone billing"),
    icon: "documents",
    description: text(
      "Zeigt die Meilensteinabnahme und den Abrechnungsstand.",
      "Displays milestone acceptance and billing status.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.milestoneBilling"],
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
  deliveryShipping: {
    label: text("Lieferung / Versand", "Delivery / shipping"),
    icon: "documents",
    description: text(
      "Gebuchte Lieferscheine und ein verfügbarer Transportstatus des Auftrags.",
      "Booked delivery notes and the order's transport status when available.",
    ),
    category: "table",
    permission: salesRead,
    dataNeeds: ["sales.order.documents", "sales.order.shippingStatus"],
  },
  documentFlow: {
    label: text("Belegfluss", "Document flow"),
    icon: "documents",
    description: text(
      "Berechtigte Belege und ihre tatsächlichen Quellen, je Vorgang oder Auftragsposition.",
      "Authorized documents and their retained sources, for the order or a selected line.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.documentFlow"],
  },
  documentFlowSources: {
    label: text("Quellenliste", "Source list"),
    icon: "details",
    description: text(
      "Tastaturbedienbare Liste der Belege, Zuordnungen und Mengen aus demselben Belegfluss.",
      "Keyboard-accessible list of the same documents, allocations and quantities shown in the document flow.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.documentFlow"],
  },
  replacements: {
    label: text("Ersatzlieferungen", "Replacements"),
    icon: "documents",
    description: text(
      "Freigegebene Ersatzansprüche mit eigenem Auftrag und verknüpften Lieferungen.",
      "Approved replacement claims with their order and linked deliveries.",
    ),
    category: "table",
    permission: salesRead,
    dataNeeds: ["sales.order.replacements"],
  },
  revisionHistory: {
    label: text("Auftragshistorie", "Order history"),
    icon: "documents",
    description: text(
      "Freigegebene Änderungen und Teilstornos mit Grund und vorheriger und neuer Fassung.",
      "Approved amendments and partial cancellations with a reason and before and after values.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.revisions"],
  },
  reservations: {
    label: text("Reservierungen", "Reservations"),
    icon: "details",
    description: text(
      "Offene, aktuell gebundene und durch Lieferungen verbrauchte Mengen sowie zulässiger Lagerbestand je Ort und Einheit.",
      "Outstanding, currently held and delivery-consumed quantities, with authorized stock by location and unit.",
    ),
    category: "table",
    permission: "inventory.read",
    license: "module:inventory",
    dataNeeds: ["sales.order.reservations"],
  },
  fulfillmentReferences: {
    label: text("Beschaffung und Direktversand", "Purchasing and dropshipping"),
    icon: "documents",
    description: text(
      "Freigegebene Beschaffungsreferenzen und Rückmeldungen zum Direktversand.",
      "Authorized purchasing references and dropshipping progress.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.fulfillmentReferences"],
  },
  advance: {
    label: text("Vorkasse", "Advance payment"),
    icon: "documents",
    description: text(
      "Anforderung, wirksam zugeordnete Eingänge und aktueller Vorkassestatus.",
      "Advance request, effective assigned receipts and the prepayment status.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: ["sales.order.orderAdvance"],
  },
  processStatus: {
    label: text("Verkaufsprozess", "Sales process"),
    icon: "details",
    description: text(
      "Prozessprofil und Status von Rabattfreigabe und automatischer Liefervorbereitung.",
      "Process profile, discount approval and automatic delivery preparation status.",
    ),
    category: "information",
    permission: salesRead,
    dataNeeds: [
      "sales.order.processProfile",
      "sales.order.discountApproval",
      "sales.order.deliveryFollowup",
    ],
  },
  payments: {
    label: text("Zahlungen", "Payments"),
    icon: "documents",
    description: text(
      "Offene Beträge und Zahlungshistorien zu verknüpften Verkaufsrechnungen je Währung.",
      "Open amounts and payment histories for linked sales invoices in their currencies.",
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
    views:
      key === "deliveryShipping"
        ? [salesOrderQuickStudioViewKey]
        : key === "workspaceSummary"
          ? [salesOrderDetailStudioViewKey]
          : views,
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

const draftComponents: readonly StudioComplexComponent[] = (
  [
    {
      id: salesOrderDraftAddressEditorId,
      label: text("Rechnungs- und Lieferanschrift", "Billing and delivery addresses"),
      description: text(
        "Anschriften im Auftrag. Für eine separate Lieferanschrift sind Straße, Postleitzahl, Ort und Land erforderlich.",
        "Addresses for this order. A separate delivery address requires street, postal code, city and country.",
      ),
      category: "information",
      dataNeeds: ["sales.order.draft.address", "sales.order.draft.terms.shippingAddress"],
      state: "shared",
    },
    {
      id: salesOrderDraftCommercialTermsId,
      label: text("Auftragskonditionen", "Order terms"),
      description: text(
        "Belegsprache, Zahlungs- und Lieferbedingungen im Auftrag bearbeiten und aktuelle Kundenvorgaben übernehmen.",
        "Edit document language, payment terms and delivery terms for the order, and apply current customer defaults.",
      ),
      category: "information",
      dataNeeds: ["sales.order.draft.terms"],
      state: "shared",
    },
    {
      id: salesOrderDraftLineEditorId,
      label: text("Auftragspositionen bearbeiten", "Edit order lines"),
      description: text(
        "Artikel direkt suchen und einzeln oder gesammelt einfügen. Verkaufsmenge, Einheit, Preis und Rabatt per Tastatur bearbeiten. Zeilendetails zeigen Preisprüfung, Lagerposition und Umrechnung. Die Servervorschau liefert Netto, Steuer und Summen.",
        "Search for items and insert one or several at a time. Edit sales quantity, unit, price and discount by keyboard. Line details show price review, stock position and conversion. The server preview supplies net amounts, tax and totals.",
      ),
      category: "table",
      state: "shared",
      dataNeeds: ["sales.order.draft.lines"],
    },
    {
      id: salesOrderDraftTotalsId,
      label: text("Auftragssummen", "Order totals"),
      description: text(
        "Zeigt die serverseitigen Netto-, Steuer- und Bruttosummen je kaufmännischer Verkaufsmenge.",
        "Displays server-calculated order totals using commercial sales quantities.",
      ),
      category: "information",
      state: "none",
      dataNeeds: ["sales.order.draft.totals"],
    },
  ] as const
).map((metadata) => ({
  ...metadata,
  entities: ["order"],
  views: [salesOrderDetailStudioViewKey],
  modes: draftModes,
  permission: salesWrite,
  minSpan: 8,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  preview: "synthetic",
  version: 1,
}));

const quickDraftComponents: readonly StudioComplexComponent[] =
  draftComponents.map((component) => ({
    ...component,
    views: [salesOrderQuickStudioViewKey],
    modes: ["edit"],
  }));

const paymentAvailable: StudioCondition = {
  op: "eq",
  sourceId: salesOrderPaymentsAvailableId,
  value: true,
};

function sectionRule(section: Section) {
  return section === "payments" ? { rule: paymentAvailable } : {};
}

function sectionContent(
  section: Section,
  includeReadSections = false,
): StudioNode[] {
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
      .filter(
        ({ binding }) =>
          binding !== "orderNumber" &&
          (includeReadSections ||
            (binding !== "netValue" &&
              binding !== "availability" &&
              binding !== "shippingStatus")),
      )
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
  "deliveryShipping",
  "overview",
  "payments",
];

function orderSections(
  sections: readonly Section[],
  includeReadSections: boolean,
): readonly Section[] {
  return includeReadSections
    ? [
        ...sections,
        "revisionHistory",
        "reservations",
        "fulfillmentReferences",
        "serviceProofs",
        "milestoneBilling",
        "documentFlow",
        "documentFlowSources",
        "advance",
        "processStatus",
      ]
    : sections;
}

function hasUnconditionalPlacement(layout: StudioLayout, componentId: string) {
  return [...walkStudioNodes(layout.nodes)].some(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === componentId &&
      !node.rule &&
      !ancestors.some(({ rule }) => rule),
  );
}

/** Preserve reachable native disclosures when a publication hides their sections. */
export function hasSalesOrderRevisionHistoryPlacement(layout: StudioLayout) {
  return hasUnconditionalPlacement(
    layout,
    salesOrderStudioComponentIds.revisionHistory,
  );
}

export function hasSalesOrderReservationPlacement(layout: StudioLayout) {
  return hasUnconditionalPlacement(
    layout,
    salesOrderStudioComponentIds.reservations,
  );
}

export function hasSalesOrderServiceProofPlacement(layout: StudioLayout) {
  return hasUnconditionalPlacement(
    layout,
    salesOrderStudioComponentIds.serviceProofs,
  );
}

export function hasSalesOrderReplacementPlacement(
  layout: StudioLayout,
  reachable: (node: StudioNode) => boolean = (node) => !node.rule,
) {
  return [...walkStudioNodes(layout.nodes)].some(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderStudioComponentIds.replacements &&
      reachable(node) &&
      ancestors.every(reachable),
  );
}

export function hasSalesOrderDocumentFlowPlacement(
  layout: StudioLayout,
  section: "documentFlow" | "documentFlowSources",
  reachable: (node: StudioNode) => boolean = (node) => !node.rule,
) {
  return [...walkStudioNodes(layout.nodes)].some(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderStudioComponentIds[section] &&
      reachable(node) &&
      ancestors.every(reachable),
  );
}

export function hasSalesOrderAdvancePlacement(
  layout: StudioLayout,
  reachable: (node: StudioNode) => boolean = (node) => !node.rule,
) {
  return [...walkStudioNodes(layout.nodes)].some(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderStudioComponentIds.advance &&
      reachable(node) &&
      ancestors.every(reachable),
  );
}

export function hasSalesOrderProcessStatusPlacement(
  layout: StudioLayout,
  reachable: (node: StudioNode) => boolean = (node) => !node.rule,
) {
  return [...walkStudioNodes(layout.nodes)].some(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderStudioComponentIds.processStatus &&
      reachable(node) &&
      ancestors.every(reachable),
  );
}

export function salesOrderFulfillmentPlacement(
  layout: StudioLayout,
  reachable: (node: StudioNode) => boolean = (node) => !node.rule,
) {
  return [...walkStudioNodes(layout.nodes)].find(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderStudioComponentIds.fulfillmentReferences &&
      reachable(node) &&
      ancestors.every(reachable),
  );
}

function orderQuickLayout(
  locale: "de" | "en",
  defaultSection: Section,
  includeReadSections = false,
): StudioLayout {
  const sections = includeReadSections
    ? quickSections
    : quickSections.filter((section) => section !== "deliveryShipping");
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-order-tabs",
        kind: "tabs",
        span: 12,
        children: orderSections(sections, includeReadSections).map(
          (section) => ({
            id: section,
            kind: "tab",
            title: sectionMetadata[section].label[locale],
            span: 12,
            ...(section === defaultSection && { isDefault: true }),
            ...sectionRule(section),
            children: [
              {
                id: `${section}-content`,
                kind: "tabContent",
                span: 12,
                children: orderSectionContent(section, includeReadSections),
              },
            ],
          }),
        ),
      },
    ],
  };
}

export const salesOrderQuickStandardLayout = (locale: "de" | "en") =>
  orderQuickLayout(locale, "positions", true);

export const salesOrderQuickDraftStandardLayout = (locale: "de" | "en") =>
  orderQuickLayout(locale, "positions");

const detailSections: readonly Section[] = [
  "overview",
  "positions",
  "documents",
  "payments",
];

function orderStandardLayout(
  locale: "de" | "en",
  defaultSection: Section,
  includeReadSections = false,
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "order-navigation",
        kind: "navigation",
        span: 12,
        children: orderSections(detailSections, includeReadSections).map(
          (section) => ({
            id: section,
            kind: "navItem",
            title: sectionMetadata[section].label[locale],
            icon: sectionMetadata[section].icon,
            span: 12,
            ...(section === defaultSection && { isDefault: true }),
            ...sectionRule(section),
            children: orderSectionContent(section, includeReadSections),
          }),
        ),
      },
    ],
  };
}

function orderSectionContent(
  section: Section,
  includeReadSections: boolean,
): StudioNode[] {
  const content = sectionContent(section, includeReadSections);
  if (section === "documents" && includeReadSections)
    content.push(...sectionContent("replacements"));
  if (section === "positions") {
    content.push(
      {
        kind: "registered",
        id: "panel-draft-lines",
        componentId: salesOrderDraftLineEditorId,
        span: 12,
      },
      {
        kind: "registered",
        id: "panel-draft-totals",
        componentId: salesOrderDraftTotalsId,
        span: 12,
      },
    );
  }
  if (section === "overview") {
    if (includeReadSections) {
      content.push({
        kind: "field",
        id: "field-representativeReference",
        fieldId: representativeField.id,
        span: representativeField.defaultSpan,
      });
    }
    content.unshift({
      kind: "field",
      id: "field-customerId",
      fieldId: salesOrderDraftStudioFieldIds.customerId,
      span: 6,
    });
    content.push({
      kind: "registered",
      id: "panel-draft-address",
      componentId: salesOrderDraftAddressEditorId,
      span: 12,
    }, {
      kind: "registered",
      id: "panel-draft-commercial-terms",
      componentId: salesOrderDraftCommercialTermsId,
      span: 12,
    });
  }
  return content;
}

export function salesOrderDetailStandardLayout(locale: "de" | "en"): StudioLayout {
  const layout = orderStandardLayout(locale, "positions", true);
  const navigation = layout.nodes[0];
  if (navigation?.kind !== "navigation") return layout;
  return {
    ...layout,
    nodes: [
      {
        ...navigation,
        children: navigation.children.map((entry) =>
          entry.id === "positions" && entry.kind === "navItem"
            ? {
                ...entry,
                children: [
                  ...sectionContent("workspaceSummary"),
                  ...entry.children,
                ],
              }
            : entry,
        ),
      },
    ],
  };
}

export function salesOrderDraftStandardLayout(locale: "de" | "en"): StudioLayout {
  const draftField = (id: string, fieldId: string, span: 6 | 12): StudioNode => ({
    id, kind: "field", fieldId, span,
  });
  const draftComponent = (id: string, componentId: string): StudioNode => ({
    id, kind: "registered", componentId, span: 12,
  });
  return {
    schemaVersion: 2,
    layoutType: "form",
    nodes: [
      {
        id: "order-parties",
        kind: "group",
        title: text("Kunde und Anschrift", "Customer and address")[locale],
        span: 6,
        appearance: { gap: "small", border: false },
        children: [
          draftField("field-customerId", salesOrderDraftStudioFieldIds.customerId, 12),
          draftComponent("panel-draft-address", salesOrderDraftAddressEditorId),
        ],
      },
      {
        id: "order-terms",
        kind: "group",
        title: text("Auftragsdaten", "Order details")[locale],
        span: 6,
        appearance: { gap: "small", border: false },
        children: [
          draftField("field-currency", salesOrderDraftStudioFieldIds.currency, 6),
          draftField("field-promisedDeliveryOn", salesOrderStudioFieldIds.promisedDeliveryOn, 6),
          draftComponent("panel-draft-commercial-terms", salesOrderDraftCommercialTermsId),
        ],
      },
      draftComponent("panel-draft-lines", salesOrderDraftLineEditorId),
      draftComponent("panel-draft-totals", salesOrderDraftTotalsId),
    ],
  };
}

/** A published read layout may omit draft controls. Use the native standard for that edit session. */
export function canUseSalesOrderDraftStudioLayout(
  layout: StudioLayout,
  mode: DraftMode,
) {
  const placedFields = new Set<string>();
  const placedComponents = new Set<string>();
  for (const { node, ancestors } of walkStudioNodes(layout.nodes)) {
    if (node.rule || ancestors.some((ancestor) => ancestor.rule)) continue;
    if (node.kind === "field") {
      const field = detailFields.find(({ id }) => id === node.fieldId);
      if (
        field &&
        studioFieldVisible(field, node, mode) &&
        !field.readOnlyIn.includes(mode) &&
        field.writePermission === salesWrite
      )
        placedFields.add(node.fieldId);
    }
    if (node.kind === "registered") placedComponents.add(node.componentId);
  }
  return (
    Object.values(salesOrderDraftStudioFieldIds).every((id) =>
      placedFields.has(id),
    ) &&
    placedComponents.has(salesOrderDraftAddressEditorId) &&
    placedComponents.has(salesOrderDraftLineEditorId)
  );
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
  modes: quickModes,
  fields: quickFields,
  complexComponents: [
    ...components.filter(({ views }) => views.includes(salesOrderQuickStudioViewKey)),
    ...quickDraftComponents,
  ],
  previewContexts: [
    ...common.previewContexts,
    {
      id: "synthetic-quick-order-edit",
      label: text("Auftragsentwurf bearbeiten", "Edit order draft"),
      mode: "edit",
      values: {},
    },
  ],
  layoutTypes: ["tabs", "form"],
  standardLayout: salesOrderQuickStandardLayout("en"),
} satisfies StudioView;

export const salesOrderDetailStudioView = {
  ...common,
  key: salesOrderDetailStudioViewKey,
  label: text("Auftrag – Auftragsakte", "Order – Full record"),
  modes: detailModes,
  fields: detailFields,
  complexComponents: [
    ...components.filter(({ views }) =>
      views.includes(salesOrderDetailStudioViewKey),
    ),
    ...draftComponents,
  ],
  previewContexts: [
    ...common.previewContexts,
    {
      id: "synthetic-order-create",
      label: text("Direktentwurf anlegen", "Create direct draft"),
      mode: "create",
      values: {},
    },
    {
      id: "synthetic-order-edit",
      label: text("Direktentwurf bearbeiten", "Edit direct draft"),
      mode: "edit",
      values: {},
    },
  ],
  layoutTypes: ["tree", "hybrid", "tabs", "form"],
  standardLayout: salesOrderDetailStandardLayout("en"),
} satisfies StudioView;
