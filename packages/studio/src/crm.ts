import {
  crmPartnerContactChannels,
  crmPartnerContactIdentityKeys,
  crmPartnerContactKinds,
} from "../../schemas/src/crm-partner-contact.ts";
import {
  studioSpans,
  type StudioField,
  type StudioLayout,
  type StudioNode,
  type StudioMode,
  type StudioText,
  type StudioView,
} from "./layout.ts";

function text(de: string, en: string): StudioText {
  return { de, en };
}

const identity = text("Identität", "Identity");
const communication = text("Kommunikation", "Communication");
const organization = text("Organisation", "Organization");
const preference = text("Kontaktpräferenzen", "Contact preferences");
const modes = ["create", "edit"] as const satisfies readonly StudioMode[];
const module = "crm";
const entity = "partner_contact";

export const partnerContactKindLabels = {
  contact: text("Ansprechpartner", "Contact"),
  general: text("Allgemein", "General"),
  sales: text("Vertrieb", "Sales"),
  purchasing: text("Einkauf", "Purchasing"),
  accounting: text("Buchhaltung", "Accounting"),
  inside_sales: text("Innendienst", "Inside sales"),
  support: text("Support", "Support"),
} satisfies Record<(typeof crmPartnerContactKinds)[number], StudioText>;

export const partnerContactChannelLabels = {
  email: text("E-Mail", "Email"),
  phone: text("Telefon", "Phone"),
  mobile: text("Mobil", "Mobile"),
} satisfies Record<(typeof crmPartnerContactChannels)[number], StudioText>;

const keys = {
  kind: {
    label: text("Funktion", "Function"),
    category: identity,
    sample: "contact",
    dataType: "enum",
    control: "select",
  },
  name: {
    label: text("Anzeigename", "Display name"),
    category: identity,
    sample: "Sofia Weber",
  },
  salutation: {
    label: text("Anrede", "Salutation"),
    category: identity,
    sample: "Ms.",
  },
  title: { label: text("Titel", "Title"), category: identity, sample: "" },
  firstName: {
    label: text("Vorname", "First name"),
    category: identity,
    sample: "Sofia",
  },
  lastName: {
    label: text("Nachname", "Last name"),
    category: identity,
    sample: "Weber",
  },
  department: {
    label: text("Abteilung", "Department"),
    category: organization,
    sample: "Service",
  },
  jobTitle: {
    label: text("Position", "Job title"),
    category: organization,
    sample: "Coordinator",
  },
  email: {
    label: partnerContactChannelLabels.email,
    category: communication,
    sample: "contact@example.invalid",
  },
  phone: {
    label: partnerContactChannelLabels.phone,
    category: communication,
    sample: "+49 30 555 0100",
  },
  mobile: {
    label: partnerContactChannelLabels.mobile,
    category: communication,
    sample: "+49 151 555 0100",
  },
  preferredChannel: {
    label: text("Bevorzugter Kontaktweg", "Preferred contact channel"),
    category: preference,
    sample: "email",
    dataType: "enum",
    control: "select",
    helpText: text(
      "Für den gewählten Kontaktweg muss ein passender Wert hinterlegt sein.",
      "Enter a matching value for the selected contact channel.",
    ),
  },
  preferred: {
    label: text("Bevorzugter Ansprechpartner", "Preferred contact"),
    category: preference,
    sample: "false",
    dataType: "boolean",
    control: "checkbox",
  },
} as const satisfies Record<
  string,
  Pick<StudioField, "label" | "category" | "sample"> &
    Partial<Pick<StudioField, "dataType" | "control" | "helpText">>
>;

export type PartnerContactFieldKey = keyof typeof keys;
export type PartnerContactFieldId =
  `erp.partnerContact.${PartnerContactFieldKey}`;

export function partnerContactFieldId(
  key: PartnerContactFieldKey,
): PartnerContactFieldId {
  return `erp.partnerContact.${key}`;
}

export const partnerContactFieldKeys = Object.keys(
  keys,
) as PartnerContactFieldKey[];

export const partnerContactStudioFields: readonly StudioField[] =
  partnerContactFieldKeys.map((key) => {
    const field = keys[key];
    return {
      dataType: "string",
      control: "text",
      ...field,
      id: partnerContactFieldId(key),
      module,
      entity,
      binding: key,
      defaultSpan: 6,
      allowedSpans: studioSpans,
      requiredIn: key === "kind" ? modes : [],
      readOnlyIn: [],
      modes,
      readPermission: "crm.read",
      writePermission: "crm.write",
      introducedIn: 2,
      status: "active",
    };
  });

function field(key: PartnerContactFieldKey) {
  return {
    id: `crm-contact-${key}`,
    kind: "field",
    fieldId: partnerContactFieldId(key),
    span: 6,
  } as const;
}

const required = crmPartnerContactIdentityKeys.map(partnerContactFieldId);

export const partnerContactStudioView = {
  key: "crm.partner.contact",
  module,
  entity,
  label: text(
    "Geschäftspartner · Ansprechpartner",
    "Business partners · Contact",
  ),
  fields: partnerContactStudioFields,
  modes,
  layoutTypes: ["form", "tabs", "tree", "hybrid"],
  // Every valid channel and identity input must be reachable in both modes.
  // The domain validator still decides which values a contact actually needs.
  conditionallyRequiredFields: { create: required, edit: required },
  conditionSources: [
    {
      id: partnerContactFieldId("kind"),
      label: keys.kind.label,
      type: "enum",
      values: crmPartnerContactKinds,
    },
    {
      id: partnerContactFieldId("preferredChannel"),
      label: keys.preferredChannel.label,
      type: "enum",
      values: crmPartnerContactChannels,
    },
  ],
  previewContexts: [
    {
      id: "new-contact",
      label: text("Neuer Ansprechpartner", "New contact"),
      mode: "create",
      values: {
        [partnerContactFieldId("kind")]: "contact",
        [partnerContactFieldId("preferredChannel")]: null,
      },
    },
    {
      id: "email-preference",
      label: text("Kontakt per E-Mail", "Email preference"),
      mode: "edit",
      values: {
        [partnerContactFieldId("kind")]: "support",
        [partnerContactFieldId("preferredChannel")]: "email",
      },
    },
    {
      id: "phone-preference",
      label: text("Kontakt per Telefon", "Phone preference"),
      mode: "edit",
      values: {
        [partnerContactFieldId("kind")]: "contact",
        [partnerContactFieldId("preferredChannel")]: "phone",
      },
    },
  ],
  standardLayout: {
    schemaVersion: 2,
    layoutType: "hybrid",
    nodes: [
      {
        id: "crm-contact-navigation",
        kind: "navigation",
        span: 12,
        children: [
          {
            id: "crm-contact-navigation-group",
            kind: "navGroup",
            title: "Contact sections",
            span: 12,
            children: [
              {
                id: "crm-contact-profile",
                kind: "navItem",
                title: "Contact profile",
                icon: "contact",
                span: 12,
                isDefault: true,
                children: [
                  {
                    id: "crm-contact-profile-tabs",
                    kind: "tabs",
                    span: 12,
                    children: [
                      {
                        id: "crm-contact-identity-tab",
                        kind: "tab",
                        title: "Identity",
                        span: 12,
                        isDefault: true,
                        children: [
                          {
                            id: "crm-contact-identity-content",
                            kind: "tabContent",
                            span: 12,
                            children: [
                              {
                                id: "crm-contact-name-group",
                                kind: "group",
                                span: 12,
                                children: [
                                  field("kind"),
                                  field("name"),
                                  field("salutation"),
                                  field("title"),
                                  field("firstName"),
                                  field("lastName"),
                                ],
                              },
                            ],
                          },
                        ],
                      },
                      {
                        id: "crm-contact-organization-tab",
                        kind: "tab",
                        title: "Organization",
                        span: 12,
                        children: [
                          {
                            id: "crm-contact-organization-content",
                            kind: "tabContent",
                            span: 12,
                            children: [
                              {
                                id: "crm-contact-organization-group",
                                kind: "group",
                                span: 12,
                                children: [
                                  field("department"),
                                  field("jobTitle"),
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              {
                id: "crm-contact-communication",
                kind: "navItem",
                title: "Communication",
                icon: "communication",
                span: 12,
                children: [
                  {
                    id: "crm-contact-communication-tabs",
                    kind: "tabs",
                    span: 12,
                    children: [
                      {
                        id: "crm-contact-channels-tab",
                        kind: "tab",
                        title: "Channels",
                        span: 12,
                        isDefault: true,
                        children: [
                          {
                            id: "crm-contact-channels-content",
                            kind: "tabContent",
                            span: 12,
                            children: [
                              {
                                id: "crm-contact-channels-group",
                                kind: "group",
                                span: 12,
                                children: [
                                  field("email"),
                                  field("phone"),
                                  field("mobile"),
                                ],
                              },
                            ],
                          },
                        ],
                      },
                      {
                        id: "crm-contact-preferences-tab",
                        kind: "tab",
                        title: "Preferences",
                        span: 12,
                        children: [
                          {
                            id: "crm-contact-preferences-content",
                            kind: "tabContent",
                            span: 12,
                            children: [
                              field("preferredChannel"),
                              field("preferred"),
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
} satisfies StudioView;

const germanContactTitles: Readonly<Record<string, string>> = {
  "crm-contact-navigation-group": "Kontaktbereiche",
  "crm-contact-profile": "Kontaktprofil",
  "crm-contact-identity-tab": "Identifikation",
  "crm-contact-organization-tab": "Organisation",
  "crm-contact-communication": "Kommunikation",
  "crm-contact-channels-tab": "Kontaktwege",
  "crm-contact-preferences-tab": "Präferenzen",
};

/** Display labels of the delivered template in the current locale. */
export function localizePartnerContactStandard(
  layout: StudioLayout,
  locale: "de" | "en",
): StudioLayout {
  if (locale === "en") return layout;
  function localize(node: StudioNode): StudioNode {
    if (!("children" in node)) return node;
    return {
      ...node,
      title: germanContactTitles[node.id] ?? node.title,
      children: node.children.map(localize),
    };
  }
  return { ...layout, nodes: layout.nodes.map(localize) };
}
