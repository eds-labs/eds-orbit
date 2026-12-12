import { walkStudioNodes } from "./layout.ts";
import type {
  StudioComplexComponent,
  StudioLayout,
  StudioView,
} from "./layout.ts";

export const salesOfferDetailStudioViewKey = "sales.offer.detail";
export const salesOfferLineEditorId = "sales.offer.line-editor";
export const salesOfferTotalsId = "sales.offer.totals";

const draftModes = ["create", "edit"] as const;
const draftComponent = {
  entities: ["offer"],
  views: [salesOfferDetailStudioViewKey],
  modes: draftModes,
  permission: "sales.write",
  minSpan: 8,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  preview: "synthetic",
  version: 1,
} as const;

const components = [
  {
    ...draftComponent,
    id: salesOfferLineEditorId,
    label: { de: "Angebotspositionen", en: "Offer line items" },
    description: {
      de: "Bearbeitet Verkaufsmenge, erlaubte Verkaufseinheit und Preis je Einheit. Der Server liefert Faktor und buchbare Basismenge.",
      en: "Edits sales quantity, eligible sales unit and price per unit. The server supplies the factor and bookable base quantity.",
    },
    category: "table",
    state: "shared",
    dataNeeds: ["sales.offer.draft.lines"],
  },
  {
    ...draftComponent,
    id: salesOfferTotalsId,
    label: { de: "Angebotssummen", en: "Offer totals" },
    description: {
      de: "Zeigt die serverseitigen Netto-, Steuer- und Bruttosummen je kaufmännischer Verkaufsmenge.",
      en: "Displays server-calculated offer totals using commercial sales quantities.",
    },
    category: "information",
    state: "none",
    dataNeeds: ["sales.offer.draft.totals"],
  },
] satisfies readonly StudioComplexComponent[];

export function salesOfferDraftStandardLayout(
  _locale: "de" | "en",
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "form",
    nodes: [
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
    ],
  };
}

/** An editor layout must keep its native position grid reachable in both draft modes. */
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

export const salesOfferDetailStudioView = {
  key: salesOfferDetailStudioViewKey,
  module: "sales",
  entity: "offer",
  label: { de: "Angebot – Positionseditor", en: "Offer – Line editor" },
  fields: [],
  modes: draftModes,
  layoutTypes: ["form"],
  standardLayout: salesOfferDraftStandardLayout("en"),
  complexComponents: components,
  previewContexts: [
    {
      id: "synthetic-offer-create",
      label: { de: "Angebot anlegen", en: "Create offer" },
      mode: "create",
      values: {},
    },
    {
      id: "synthetic-offer-edit",
      label: { de: "Angebot bearbeiten", en: "Edit offer" },
      mode: "edit",
      values: {},
    },
  ],
} satisfies StudioView;
