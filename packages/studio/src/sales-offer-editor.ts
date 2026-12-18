import {
  salesDispatchStatusComponent,
  salesDispatchStatusNode,
} from "./sales-dispatch.ts";
import { studioFieldVisible, walkStudioNodes } from "./layout.ts";
import type {
  StudioComplexComponent,
  StudioField,
  StudioIcon,
  StudioLayout,
  StudioMode,
  StudioNode,
  StudioPreviewContext,
  StudioText,
  StudioView,
} from "./layout.ts";

export const salesOfferDetailStudioViewKey = "sales.offer.detail";
export const salesOfferQuickStudioViewKey = "sales.offer.quick";
export const salesOfferLineEditorId = "sales.offer.line-editor";
export const salesOfferTotalsId = "sales.offer.totals";

export const salesOfferStudioFieldIds = {
  reference: "sales.offer.reference",
  customerName: "sales.offer.customerName",
  revision: "sales.offer.revision",
  createdAt: "sales.offer.createdAt",
  status: "sales.offer.status",
  validThrough: "sales.offer.validThrough",
  currency: "sales.offer.currency",
} as const;

export const salesOfferRecordStudioComponentIds = {
  overview: "sales.offer.overview",
  positions: "sales.offer.positions",
  totals: "sales.offer.summary-totals",
  revisions: "sales.offer.revisions",
  dispatchStatus: "sales.offer.dispatch-status",
} as const;

const text = (de: string, en: string): StudioText => ({ de, en });
const salesRead = "sales.read";
const salesWrite = "sales.write";
const viewModes = ["view"] as const;
const draftModes = ["create", "edit"] as const;
const detailModes = [...draftModes, ...viewModes] as const;
const quickModes = ["view", "edit"] as const;

const fieldMetadata = {
  reference: [text("Angebot", "Offer"), "AG-2026-1042"],
  customerName: [text("Kunde", "Customer"), "Nordlicht Technik GmbH"],
  revision: [text("Fassung", "Revision"), "2"],
  createdAt: [text("Angebotsdatum", "Offer date"), "2026-12-03"],
  status: [text("Status", "Status"), "Released"],
  validThrough: [text("Gültig bis", "Valid through"), "2026-12-30"],
  currency: [text("Währung", "Currency"), "EUR"],
} as const;

type Field = keyof typeof fieldMetadata;
const fields: readonly StudioField[] = (
  Object.keys(fieldMetadata) as Field[]
).map((binding) => {
  const [label, sample] = fieldMetadata[binding];
  const editable = binding === "validThrough";
  return {
    id: salesOfferStudioFieldIds[binding],
    module: "sales",
    entity: "offer",
    binding,
    label,
    category: text("Kopfdaten", "Offer details"),
    sample,
    dataType: binding === "revision" ? "number" : "string",
    control: binding === "revision" ? "number" : "text",
    defaultSpan: 6,
    allowedSpans: [4, 6, 8, 12],
    requiredIn: [],
    readOnlyIn: viewModes,
    modes: editable ? detailModes : viewModes,
    readPermission: salesRead,
    writePermission: editable ? salesWrite : null,
    introducedIn: binding === "createdAt" ? 3 : 2,
    status: "active",
  };
});

const commonComponent = {
  entities: ["offer"],
  minSpan: 8,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  preview: "synthetic",
  version: 1,
} as const;

const existingComponents = [
  {
    ...commonComponent,
    id: salesOfferLineEditorId,
    label: text("Angebotspositionen", "Offer line items"),
    description: text(
      "Artikel direkt suchen und einzeln oder gesammelt einfügen. Verkaufsmenge, Einheit, Preis und Rabatt per Tastatur bearbeiten. Lagerposition und Angebotstexte stehen in den Zeilendetails. Die Servervorschau liefert Netto, Steuer und Summen.",
      "Search for items and insert one or several at a time. Edit sales quantity, unit, price and discount by keyboard. Line details show stock position and offer text. The server preview supplies net amounts, tax and totals.",
    ),
    category: "table",
    state: "shared",
    dataNeeds: ["sales.offer.draft.lines"],
  },
  {
    ...commonComponent,
    id: salesOfferTotalsId,
    label: text("Angebotssummen", "Offer totals"),
    description: text(
      "Zeigt die serverseitigen Netto-, Steuer- und Bruttosummen je kaufmännischer Verkaufsmenge.",
      "Displays server-calculated offer totals using commercial sales quantities.",
    ),
    category: "information",
    state: "none",
    dataNeeds: ["sales.offer.draft.totals"],
  },
] as const;

const recordComponents = [
  {
    id: salesOfferRecordStudioComponentIds.overview,
    label: text("Gespeicherte Angebotsdaten", "Saved offer details"),
    description: text(
      "Zeigt Adressen und Konditionen der ausgewählten Angebotsfassung.",
      "Displays addresses and terms from the selected offer revision.",
    ),
    category: "information",
    dataNeeds: ["sales.offer.snapshot.terms"],
  },
  {
    id: salesOfferRecordStudioComponentIds.positions,
    label: text("Angebotspositionen", "Offer line items"),
    description: text(
      "Zeigt Menge, Verkaufseinheit, Faktor und Preis der gespeicherten Fassung.",
      "Displays quantity, sales unit, factor and price from the saved revision.",
    ),
    category: "table",
    dataNeeds: ["sales.offer.snapshot.lines"],
  },
  {
    id: salesOfferRecordStudioComponentIds.totals,
    label: text("Gespeicherte Angebotssummen", "Saved offer totals"),
    description: text(
      "Zeigt die berechneten Netto-, Steuer- und Bruttosummen der Angebotsfassung.",
      "Displays the calculated net, tax and gross totals of the offer revision.",
    ),
    category: "information",
    dataNeeds: ["sales.offer.snapshot.totals"],
  },
  {
    id: salesOfferRecordStudioComponentIds.revisions,
    label: text("Angebotsfassungen", "Offer revisions"),
    description: text(
      "Öffnet vorhandene Fassungen als historische Lesebelege.",
      "Opens existing versions as historical read-only records.",
    ),
    category: "table",
    dataNeeds: ["sales.offer.revisions"],
  },
] as const;

function offerComponents(
  viewKey: string,
  editModes: readonly StudioMode[],
): readonly StudioComplexComponent[] {
  return [
    ...existingComponents.map((component) => ({
      ...component,
      views: [viewKey],
      modes: editModes,
      permission: salesWrite,
    })),
    ...recordComponents.map((component) => ({
      ...commonComponent,
      ...component,
      state: "none" as const,
      views: [viewKey],
      modes: viewModes,
      permission: salesRead,
    })),
    salesDispatchStatusComponent(
      salesOfferRecordStudioComponentIds.dispatchStatus,
      "offer",
      [viewKey],
    ),
  ];
}

const draftNodes = (): StudioNode[] => [
  {
    id: "panel-offer-lines",
    kind: "registered",
    componentId: salesOfferLineEditorId,
    span: 12,
  },
  {
    id: "panel-offer-totals",
    kind: "registered",
    componentId: salesOfferTotalsId,
    span: 12,
  },
];

function fieldNode(field: StudioField): StudioNode {
  return {
    id: "field-" + field.binding,
    kind: "field",
    fieldId: field.id,
    span: field.defaultSpan,
  };
}

export function salesOfferDraftStandardLayout(
  _locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "form",
    nodes: [
      fieldNode(fields.find(({ binding }) => binding === "validThrough")!),
      ...draftNodes(),
    ],
  };
}

const sections = ["overview", "positions", "revisions"] as const;
type Section = (typeof sections)[number];

const sectionMetadata = {
  overview: { title: text("Übersicht", "Overview"), icon: "overview" },
  positions: { title: text("Positionen", "Line items"), icon: "sales" },
  revisions: { title: text("Fassungen", "Revisions"), icon: "documents" },
} satisfies Record<Section, { title: StudioText; icon: StudioIcon }>;

function readNode(
  key: keyof typeof salesOfferRecordStudioComponentIds,
): StudioNode {
  return {
    id: "panel-offer-" + key + "-record",
    kind: "registered",
    componentId: salesOfferRecordStudioComponentIds[key],
    span: 12,
  };
}

function sectionContent(section: Section, draft = false): StudioNode[] {
  switch (section) {
    case "overview":
      return [
        ...fields
          .filter(({ binding }) => !draft || binding !== "createdAt")
          .map(fieldNode),
        readNode("overview"),
        readNode("totals"),
        salesDispatchStatusNode(
          salesOfferRecordStudioComponentIds.dispatchStatus,
        ),
      ];
    case "positions":
      return [readNode("positions"), ...draftNodes()];
    case "revisions":
      return [readNode("revisions")];
  }
}

function quickLayout(locale: "de" | "en", draft: boolean): StudioLayout {
  const defaultSection = draft ? "positions" : "overview";
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-offer-tabs",
        kind: "tabs",
        span: 12,
        children: sections.map((section) => ({
          id: section,
          kind: "tab",
          title: sectionMetadata[section].title[locale],
          span: 12,
          ...(section === defaultSection && { isDefault: true }),
          children: [
            {
              id: section + "-content",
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

export const salesOfferQuickStandardLayout = (locale: "de" | "en") =>
  quickLayout(locale, false);

export const salesOfferQuickDraftStandardLayout = (locale: "de" | "en") =>
  quickLayout(locale, true);

export function salesOfferRecordStandardLayout(
  locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "offer-navigation",
        kind: "navigation",
        span: 12,
        children: sections.map((section) => ({
          id: section,
          kind: "navItem",
          title: sectionMetadata[section].title[locale],
          icon: sectionMetadata[section].icon,
          span: 12,
          ...(section === "overview" && { isDefault: true }),
          children: sectionContent(section),
        })),
      },
    ],
  };
}

/** A read layout may omit the native position grid required by the owning editor. */
export function canUseSalesOfferDraftStudioLayout(
  layout: StudioLayout,
): boolean {
  for (const { node, ancestors } of walkStudioNodes(layout.nodes)) {
    if (
      node.kind === "registered" &&
      node.componentId === salesOfferLineEditorId &&
      !node.rule &&
      !ancestors.some(({ rule }) => rule)
    )
      return true;
  }
  return false;
}

/** Older editor-only publications stay available for editing and fall back in View mode. */
export function canUseSalesOfferRecordStudioLayout(
  layout: StudioLayout,
): boolean {
  for (const { node } of walkStudioNodes(layout.nodes)) {
    if (
      (node.kind === "registered" &&
        (node.componentId ===
          salesOfferRecordStudioComponentIds.dispatchStatus ||
          recordComponents.some(({ id }) => id === node.componentId))) ||
      (node.kind === "field" &&
        fields.some(
          (field) =>
            field.id === node.fieldId &&
            studioFieldVisible(field, node, "view"),
        ))
    )
      return true;
  }
  return false;
}

const preview: Record<StudioMode, StudioPreviewContext> = {
  view: {
    id: "synthetic-offer-view",
    label: text("Angebotsfassung ansehen", "View offer revision"),
    mode: "view",
    values: {},
  },
  create: {
    id: "synthetic-offer-create",
    label: text("Angebot anlegen", "Create offer"),
    mode: "create",
    values: {},
  },
  edit: {
    id: "synthetic-offer-edit",
    label: text("Angebot bearbeiten", "Edit offer"),
    mode: "edit",
    values: {},
  },
};

export const salesOfferDetailStudioView = {
  key: salesOfferDetailStudioViewKey,
  module: "sales",
  entity: "offer",
  label: text("Angebot – Angebotsakte", "Offer – Full record"),
  fields,
  modes: detailModes,
  layoutTypes: ["tree", "hybrid", "tabs", "form"],
  standardLayout: salesOfferRecordStandardLayout("en"),
  complexComponents: offerComponents(salesOfferDetailStudioViewKey, draftModes),
  previewContexts: [preview.view, preview.create, preview.edit],
} satisfies StudioView;

export const salesOfferQuickStudioView = {
  key: salesOfferQuickStudioViewKey,
  module: "sales",
  entity: "offer",
  label: text("Angebot – Schnellansicht", "Offer – Quick view"),
  fields: fields.map((field) => ({
    ...field,
    modes: quickModes.filter((mode) => field.modes.includes(mode)),
  })),
  modes: quickModes,
  layoutTypes: ["tabs", "form"],
  standardLayout: salesOfferQuickStandardLayout("en"),
  complexComponents: offerComponents(salesOfferQuickStudioViewKey, ["edit"]),
  previewContexts: [preview.view, preview.edit],
} satisfies StudioView;
