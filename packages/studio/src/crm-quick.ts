import type {
  StudioComplexComponent,
  StudioLayout,
  StudioView,
} from "./layout.ts";

export const quickPartnerStudioViewKey = "crm.partner.quick";

export const quickPartnerStudioComponentIds = {
  summary: "crm.partner.quick.summary",
  addresses: "crm.partner.quick.addresses",
  contacts: "crm.partner.quick.contacts",
} as const;

const definitions = {
  summary: {
    label: { de: "Übersicht", en: "Summary" },
    description: {
      de: "Name, Typ und Sperrstatus des Geschäftspartners.",
      en: "Partner name, type and blocked status.",
    },
    dataNeeds: ["partner"],
  },
  addresses: {
    label: { de: "Adressen", en: "Addresses" },
    description: {
      de: "Vorhandene Geschäftspartneradressen.",
      en: "Existing partner addresses.",
    },
    dataNeeds: ["partner.addresses"],
  },
  contacts: {
    label: { de: "Ansprechpartner", en: "Contacts" },
    description: {
      de: "Vorhandene Ansprechpartner des Geschäftspartners.",
      en: "Existing partner contacts.",
    },
    dataNeeds: ["partner.contacts"],
  },
} satisfies Record<
  keyof typeof quickPartnerStudioComponentIds,
  Pick<StudioComplexComponent, "label" | "description" | "dataNeeds">
>;

const components: readonly StudioComplexComponent[] = (
  Object.keys(definitions) as (keyof typeof definitions)[]
).map((key) => ({
  ...definitions[key],
  id: quickPartnerStudioComponentIds[key],
  category: key === "summary" ? "information" : "table",
  entities: ["partner"],
  views: [quickPartnerStudioViewKey],
  modes: ["view"],
  permission: "crm.read",
  minSpan: 6,
  defaultSpan: 12,
  properties: {},
  repeatable: false,
  state: "none",
  preview: "synthetic",
  version: 1,
}));

export function quickPartnerStandardLayout(locale: "de" | "en"): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "quick-partner-tabs",
        kind: "tabs",
        span: 12,
        children: (
          Object.keys(definitions) as (keyof typeof definitions)[]
        ).map((key) => ({
          id: key,
          kind: "tab",
          title: definitions[key].label[locale],
          span: 12,
          children: [
            {
              id: `${key}-content`,
              kind: "tabContent",
              span: 12,
              children: [
                {
                  id: `panel-${key}`,
                  kind: "registered",
                  componentId: quickPartnerStudioComponentIds[key],
                  span: 12,
                },
              ],
            },
          ],
        })),
      },
    ],
  };
}

export const quickPartnerStudioView = {
  key: quickPartnerStudioViewKey,
  module: "crm",
  entity: "partner",
  label: {
    de: "Geschäftspartner – Schnellansicht",
    en: "Business partner – Quick view",
  },
  modes: ["view"],
  layoutTypes: ["tabs", "form"],
  fields: [],
  complexComponents: components,
  standardLayout: quickPartnerStandardLayout("en"),
} satisfies StudioView;
