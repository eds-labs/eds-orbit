import {
  studioSpans,
  type StudioComplexComponent,
  type StudioField,
  type StudioLayout,
  type StudioMode,
  type StudioNode,
  type StudioText,
  type StudioView,
} from "./layout.ts";

export const partnerDetailViewKey = "crm.partner.detail";
// The separate crm.partner.quick reference remains a read-only pilot.
export const partnerQuickEditViewKey = "crm.partner.quick-edit";

const text = (de: string, en: string): StudioText => ({ de, en });
const modes = ["view", "edit"] as const satisfies readonly StudioMode[];
const identity = text("Identität", "Identity");
const field = "erp.partner";

const fieldInputs = {
  name: {
    label: text("Name", "Name"),
    sample: "Nordwerk GmbH",
    dataType: "string",
    control: "text",
    required: true,
  },
  kind: {
    label: text("Partnertyp", "Partner type"),
    sample: "business",
    dataType: "enum",
    control: "select",
  },
  blocked: {
    label: text("Partnersperre", "Partner block"),
    sample: "false",
    dataType: "boolean",
    control: "checkbox",
  },
  roles: {
    label: text("CRM-Etiketten", "CRM labels"),
    sample: "customer, supplier",
    dataType: "string",
    control: "text",
    readOnly: true,
  },
  updatedAt: {
    label: text("Geändert am", "Last updated"),
    sample: "2026-11-18",
    dataType: "string",
    control: "text",
    readOnly: true,
  },
} as const satisfies Record<
  string,
  Pick<StudioField, "label" | "sample" | "dataType" | "control"> & {
    required?: boolean;
    readOnly?: boolean;
  }
>;

export const partnerFields = Object.entries(fieldInputs).map(
  ([binding, entry]): StudioField => ({
    id: `${field}.${binding}`,
    module: "crm",
    entity: "partner",
    binding,
    label: entry.label,
    category: identity,
    sample: entry.sample,
    dataType: entry.dataType,
    control: entry.control,
    defaultSpan: 6,
    allowedSpans: studioSpans,
    requiredIn: "required" in entry ? ["edit"] : [],
    readOnlyIn: "readOnly" in entry ? modes : ["view"],
    modes,
    readPermission: "crm.read",
    writePermission: "readOnly" in entry ? null : "crm.write",
    introducedIn: 2,
    status: "active",
  }),
);

const panel = {
  profiles: {
    label: text(
      "Kunden- und Lieferantenprofile",
      "Customer and supplier profiles",
    ),
    permission: "crm.read",
    data: "partner.profiles",
    quick: true,
  },
  addresses: {
    label: text("Adressen", "Addresses"),
    permission: "crm.read",
    data: "partner.addresses",
    quick: true,
  },
  contacts: {
    label: text("Ansprechpartner", "Contacts"),
    permission: "crm.read",
    data: "partner.contacts",
    quick: true,
  },
  conversation: {
    label: text("Gesprächsnotizen", "Conversation notes"),
    permission: "crm.partner.notes.read",
    data: "partner.notes.conversation",
    quick: true,
    own: true,
  },
  customer_internal: {
    label: text("Interne Kundenhinweise", "Internal customer notes"),
    permission: "crm.partner.notes.read",
    data: "partner.notes.customer_internal",
    own: true,
  },
  supplier_internal: {
    label: text("Interne Lieferantennotizen", "Internal supplier notes"),
    permission: "crm.partner.notes.read",
    data: "partner.notes.supplier_internal",
    own: true,
  },
  tax: {
    label: text("Steuerkennzeichen", "Tax identifiers"),
    permission: "crm.partner.tax.manage",
    data: "partner.tax",
    own: true,
  },
  accounting: {
    label: text("Debitor und Kreditor", "Debtor and creditor"),
    permission: "finance.read",
    license: "finance",
    data: "finance.accounting-numbers",
    own: true,
  },
  changes: {
    label: text("Änderungshistorie", "Change history"),
    permission: "crm.partner.audit.read",
    data: "partner.changes",
    quick: true,
  },
  sales: {
    label: text("Vertriebshistorie", "Sales history"),
    permission: "sales.read",
    license: "sales",
    data: "sales.partner-history",
  },
  commerce: {
    label: text("E-Commerce", "E-commerce"),
    permission: "commerce.read",
    license: "commerce",
    data: "commerce.partner.customer-context",
    quick: true,
    own: true,
  },
  purchasing: {
    label: text("Einkaufshistorie", "Purchasing history"),
    permission: "purchasing.prices.read",
    license: "purchasing",
    data: "purchasing.partner-history",
  },
  finance: {
    label: text("Finanzhistorie", "Finance history"),
    permission: "finance.read",
    license: "finance",
    data: "finance.partner-history",
  },
  contracts: {
    label: text("Vertragshistorie", "Contract history"),
    permission: "contracts.read",
    license: "contracts",
    data: "contracts.partner-history",
  },
  logistics: {
    label: text("Logistikhistorie", "Logistics history"),
    permission: "logistics.read",
    license: "logistics",
    data: "logistics.partner-history",
  },
  support: {
    label: text("Supporttickets", "Support tickets"),
    permission: "support.tickets.read",
    license: "support",
    data: "support.partner-history",
    own: true,
  },
  tasks: {
    label: text("Aufgaben", "Tasks"),
    permission: "work.read",
    license: "work",
    data: "work.partner-history",
    own: true,
  },
  calendar: {
    label: text("Termine", "Appointments"),
    permission: "collaboration.read",
    license: "collaboration",
    data: "collaboration.partner-history",
    own: true,
  },
} as const satisfies Record<
  string,
  {
    label: StudioText;
    permission: string;
    license?: string;
    data: string;
    quick?: boolean;
    own?: boolean;
  }
>;

export type PartnerStudioPanel = keyof typeof panel;

export function partnerStudioPanelId(key: PartnerStudioPanel) {
  return `crm.partner.panel.${key}`;
}

export const partnerComponents = Object.entries(panel).map(
  ([key, entry]): StudioComplexComponent => ({
    id: partnerStudioPanelId(key as PartnerStudioPanel),
    label: entry.label,
    entities: ["partner"],
    views:
      "quick" in entry
        ? [partnerDetailViewKey, partnerQuickEditViewKey]
        : [partnerDetailViewKey],
    modes,
    permission: entry.permission,
    ...("license" in entry ? { license: entry.license } : {}),
    minSpan: 12,
    defaultSpan: 12,
    repeatable: false,
    properties: {},
    dataNeeds: [entry.data],
    state:
      "own" in entry
        ? "own"
        : key === "addresses" || key === "contacts"
          ? "shared"
          : "none",
    preview: "synthetic",
    version: 1,
  }),
);

const detailGroups = [
  {
    id: "master",
    label: text("Stammdaten", "Master data"),
    entries: ["identity", "addresses", "contacts", "profiles"],
  },
  {
    id: "communication",
    label: text("Kommunikation", "Communication"),
    entries: ["conversation", "customer_internal", "supplier_internal"],
  },
  {
    id: "administration",
    label: text("Steuer und Buchhaltung", "Tax and accounting"),
    entries: ["tax", "accounting"],
  },
  {
    id: "history",
    label: text("Partnerakte", "Partner record"),
    entries: [
      "changes",
      "sales",
      "commerce",
      "purchasing",
      "finance",
      "contracts",
      "logistics",
      "support",
      "tasks",
      "calendar",
    ],
  },
] as const satisfies readonly {
  id: string;
  label: StudioText;
  entries: readonly (PartnerStudioPanel | "identity")[];
}[];

function panelContent(section: PartnerStudioPanel | "identity"): StudioNode[] {
  return section === "identity"
    ? partnerFields.map(({ binding, id, defaultSpan }) => ({
        id: `partner-${binding}`,
        kind: "field",
        fieldId: id,
        span: defaultSpan,
      }))
    : [
        {
          id: `partner-panel-${section}`,
          kind: "registered",
          componentId: partnerStudioPanelId(section),
          span: 12,
        },
      ];
}

export function partnerDetailStandardLayout(
  locale: keyof StudioText,
): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "tree",
    nodes: [
      {
        id: "partner-navigation",
        kind: "navigation",
        span: 12,
        children: detailGroups.map(({ id, label, entries }) => ({
          id: `partner-group-${id}`,
          title: label[locale],
          kind: "navGroup",
          span: 12,
          children: entries.map((entry) => ({
            id: entry,
            title: (entry === "identity" ? identity : panel[entry].label)[
              locale
            ],
            kind: "navItem",
            span: 12,
            ...(entry === "identity" ? { isDefault: true } : {}),
            children: panelContent(entry),
          })),
        })),
      },
    ],
  };
}

export function partnerQuickEditStandardLayout(
  locale: keyof StudioText,
): StudioLayout {
  const tabs = [
    "identity",
    "addresses",
    "contacts",
    "profiles",
    "conversation",
    "commerce",
    "changes",
  ] as const;
  return {
    schemaVersion: 2,
    layoutType: "tabs",
    nodes: [
      {
        id: "partner-quick-tabs",
        kind: "tabs",
        span: 12,
        children: tabs.map((tab) => ({
          id: tab,
          kind: "tab",
          title: (tab === "identity" ? identity : panel[tab].label)[locale],
          span: 12,
          children: [
            {
              id: `partner-tab-content-${tab}`,
              kind: "tabContent",
              span: 12,
              children: panelContent(tab),
            },
          ],
        })),
      },
    ],
  };
}

const common = {
  module: "crm",
  entity: "partner",
  fields: partnerFields,
  modes,
  conditionSources: [
    {
      id: "erp.partner.kind",
      type: "enum",
      label: fieldInputs.kind.label,
      values: ["business", "person"],
    },
    {
      id: "erp.partner.blocked",
      type: "boolean",
      label: fieldInputs.blocked.label,
    },
  ],
  previewContexts: [
    {
      id: "synthetic-company",
      label: text("Unternehmen", "Business"),
      mode: "edit",
      values: { "erp.partner.kind": "business", "erp.partner.blocked": false },
    },
    {
      id: "synthetic-blocked-individual",
      label: text("Gesperrte Privatperson", "Blocked individual"),
      mode: "view",
      values: { "erp.partner.kind": "person", "erp.partner.blocked": true },
    },
  ],
} as const;

export const partnerDetailStudioView = {
  ...common,
  key: partnerDetailViewKey,
  label: text("Geschäftspartner · Detailansicht", "Business partners · Detail"),
  layoutTypes: ["form", "tabs", "tree", "hybrid"],
  complexComponents: partnerComponents,
  standardLayout: partnerDetailStandardLayout("en"),
} satisfies StudioView;

export const partnerQuickEditStudioView = {
  ...common,
  key: partnerQuickEditViewKey,
  label: text(
    "Geschäftspartner · Schnellbearbeitung",
    "Business partners · Quick edit",
  ),
  layoutTypes: ["form", "tabs"],
  complexComponents: partnerComponents.filter(({ views }) =>
    views.includes(partnerQuickEditViewKey),
  ),
  standardLayout: partnerQuickEditStandardLayout("en"),
} satisfies StudioView;
