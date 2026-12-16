import type {
  StudioComplexComponent,
  StudioLayout,
  StudioView,
} from "./layout.ts";

export const salesRecurringOrdersStudioKey = "sales.recurring.orders.settings";
export const salesRecurringOrdersStatusId = "sales.recurring.orders.status";

const entity = "sales-recurring-order";
const modes = ["view"] as const;
const label = {
  de: "Wiederkehrende Aufträge",
  en: "Recurring orders",
};
const status: StudioComplexComponent = {
  id: salesRecurringOrdersStatusId,
  label: { de: "Vorlage und Termin", en: "Template and schedule" },
  description: {
    de: "Zeigt die genehmigte Auftragsvorlage und ihren Zeitplan.",
    en: "Shows the approved order template and its schedule.",
  },
  category: "information",
  entities: [entity],
  views: [salesRecurringOrdersStudioKey],
  modes,
  permission: "sales.settings",
  minSpan: 6,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  dataNeeds: ["sales.recurring.orders.template"],
  state: "none",
  preview: "synthetic",
  version: 1,
};

export function salesRecurringOrdersStandardLayout(): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "form",
    nodes: [
      {
        id: "panel-template-and-schedule",
        kind: "registered",
        componentId: status.id,
        span: status.defaultSpan,
      },
    ],
  };
}

export const salesRecurringOrdersStudioView = {
  key: salesRecurringOrdersStudioKey,
  module: "sales",
  entity,
  label,
  modes,
  fields: [],
  complexComponents: [status],
  layoutTypes: ["form"],
  standardLayout: salesRecurringOrdersStandardLayout(),
  previewContexts: [
    {
      id: "synthetic-recurring-order-template",
      label: {
        de: "Testvorlage mit Monatsrhythmus",
        en: "Synthetic monthly template",
      },
      mode: "view",
      values: {},
    },
  ],
} satisfies StudioView;
