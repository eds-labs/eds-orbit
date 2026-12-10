"use client";

import { useId, type FormEvent } from "react";
import { Alert, Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import type { StudioNavigationState } from "@/platform/studio/layout-navigation";
import {
  crmPartnerContactFields,
  crmPartnerContactHasIdentity,
  crmPartnerContactMissingPreferredChannel,
} from "../../../../../packages/schemas/src/crm-partner-contact.ts";
import {
  partnerContactChannelLabels,
  partnerContactFieldId,
  partnerContactFieldKeys,
  partnerContactKindLabels,
  partnerContactStudioView,
  type PartnerContactFieldId,
  type PartnerContactFieldKey,
} from "../../../../../packages/studio/src/crm.ts";
import type {
  StudioConditionValue,
  StudioLayout,
} from "../../../../../packages/studio/src/layout.ts";

export type PartnerRow = {
  id: string;
  name: string;
  kind: "business" | "person" | null;
  roles: string[];
  blockedAt: string | null;
  version: number;
  updatedAt: string;
};
export type PartnerChild = {
  id: string;
  kind: string;
  [field: string]: string | boolean | null;
};
export type Partner = PartnerRow & {
  addresses: PartnerChild[];
  contacts: PartnerChild[];
};
export type Section = "identity" | "addresses" | "contacts";
export type Draft = {
  section: Section;
  version: number;
  recordId?: string;
  fields: Record<string, string | boolean>;
};
type Pair = [de: string, en: string];
type Field = {
  key: string;
  label: Pair;
  required?: boolean;
  type?: string;
  options?: Record<string, Pair>;
};

const kindOptions: Record<string, Pair> = {
  business: ["Unternehmen", "Business"],
  person: ["Privatperson", "Individual"],
};
function contactOptions(labels: Record<string, { de: string; en: string }>) {
  return Object.fromEntries(
    Object.entries(labels).map(([key, { de, en }]) => [key, [de, en] as Pair]),
  );
}
const forms: Record<Section, Field[]> = {
  identity: [
    { key: "name", label: ["Name", "Name"], required: true },
    {
      key: "kind",
      label: ["Partnertyp", "Partner type"],
      options: kindOptions,
    },
    {
      key: "blocked",
      label: ["Partner gesperrt", "Partner blocked"],
      type: "checkbox",
    },
    {
      key: "confirmDistinct",
      label: [
        "Eigenständiger Partner trotz Namensgleichheit",
        "Separate partner despite matching name",
      ],
      type: "checkbox",
    },
  ],
  addresses: [
    {
      key: "kind",
      label: ["Verwendung", "Purpose"],
      required: true,
      options: {
        main: ["Hauptadresse", "Main"],
        business: ["Geschäftsadresse", "Business"],
        billing: ["Rechnungsadresse", "Billing"],
        shipping: ["Lieferadresse", "Shipping"],
        postal: ["Postadresse", "Postal"],
        registered: ["Firmensitz", "Registered office"],
        ordering: ["Bestelladresse", "Ordering"],
        returns: ["Retourenadresse", "Returns"],
      },
    },
    { key: "label", label: ["Bezeichnung", "Label"] },
    { key: "street", label: ["Straße", "Street"], required: true },
    { key: "houseNumber", label: ["Hausnummer", "House number"] },
    { key: "extra", label: ["Adresszusatz", "Address line"] },
    { key: "postalCode", label: ["Postleitzahl", "Postcode"] },
    { key: "city", label: ["Ort", "City"], required: true },
    { key: "region", label: ["Region", "Region"] },
    {
      key: "countryCode",
      label: [
        "Ländercode (ISO, 2 Buchstaben)",
        "Country code (ISO, 2 letters)",
      ],
      required: true,
    },
    {
      key: "isDefault",
      label: ["Standard für diese Verwendung", "Default for this purpose"],
      type: "checkbox",
    },
  ],
  contacts: partnerContactFieldKeys.map((key, index) => {
    const field = partnerContactStudioView.fields[index]!;
    return {
      key,
      label: [field.label.de, field.label.en],
      required: key === "kind",
      type:
        key === "email"
          ? "email"
          : key === "phone" || key === "mobile"
            ? "tel"
            : field.control === "checkbox"
              ? "checkbox"
              : undefined,
      options:
        key === "kind"
          ? contactOptions(partnerContactKindLabels)
          : key === "preferredChannel"
            ? contactOptions(partnerContactChannelLabels)
            : undefined,
    };
  }),
};

export function textFor(locale: Locale, pair: Pair) {
  return pair[locale === "de" ? 0 : 1];
}

export function newPartnerDraft(
  partner: Partner,
  section: Section,
  child?: PartnerChild,
): Draft {
  const fields: Draft["fields"] = {};
  for (const field of forms[section]) {
    const value = child?.[field.key];
    fields[field.key] = value ?? (field.type === "checkbox" ? false : "");
  }
  if (section === "identity")
    Object.assign(fields, {
      name: partner.name,
      kind: partner.kind ?? "",
      blocked: Boolean(partner.blockedAt),
    });
  return { section, version: partner.version, recordId: child?.id, fields };
}

export function partnerChange(
  draft: Draft,
  partner: Partner,
  sparseContact = false,
) {
  const { fields, section, version, recordId } = draft;
  if (section === "identity")
    return {
      version,
      operation: "update_identity",
      ...(fields.name !== partner.name ? { name: fields.name } : {}),
      ...(fields.kind && fields.kind !== partner.kind
        ? { kind: fields.kind }
        : {}),
      ...(fields.blocked !== Boolean(partner.blockedAt)
        ? { blocked: fields.blocked }
        : {}),
      confirmDistinct: fields.confirmDistinct,
    };
  const baseline =
    sparseContact && section === "contacts" && recordId
      ? partner.contacts.find(({ id }) => id === recordId)
      : undefined;
  const clean = Object.fromEntries(
    Object.entries(cleanPartnerDraftFields(fields)).filter(
      ([key, value]) =>
        !baseline ||
        key === "kind" ||
        key === "preferred" ||
        value !== (baseline[key] ?? null),
    ),
  );
  return section === "addresses"
    ? { version, operation: "save_address", id: recordId, address: clean }
    : { version, operation: "save_contact", id: recordId, contact: clean };
}

function cleanPartnerDraftFields(fields: Draft["fields"]) {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      value === "" && key !== "postalCode" ? null : value,
    ]),
  );
}

export type PartnerContactDraftIssue = {
  key: PartnerContactFieldKey;
  message: string;
};

export function partnerContactDraftIssues(
  draft: Draft,
  locale: Locale,
): PartnerContactDraftIssue[] {
  const L = (de: string, en: string) => textFor(locale, [de, en]);
  const parsed = crmPartnerContactFields.safeParse(
    cleanPartnerDraftFields(draft.fields),
  );
  if (!parsed.success) {
    return parsed.error.issues.flatMap((issue) => {
      const field = forms.contacts.find(({ key }) => key === issue.path[0]);
      if (!field) {
        return [
          {
            key: "kind",
            message: L("Prüfe die Kontaktdaten.", "Check the contact details."),
          },
        ];
      }
      const label = textFor(locale, field.label);
      const message =
        issue.code === "too_big"
          ? L(
              `${label} darf höchstens ${issue.maximum} Zeichen enthalten.`,
              `${label} must contain at most ${issue.maximum} characters.`,
            )
          : field.key === "email"
            ? L(
                "Gib eine gültige E-Mail-Adresse ein.",
                "Enter a valid email address.",
              )
            : L(`Prüfe das Feld „${label}“.`, `Check the “${label}” field.`);
      return [{ key: field.key as PartnerContactFieldKey, message }];
    });
  }

  const issues: PartnerContactDraftIssue[] = [];
  if (!crmPartnerContactHasIdentity(parsed.data)) {
    issues.push({
      key: "name",
      message: L(
        "Gib einen Namen, eine E-Mail-Adresse oder eine Telefonnummer an.",
        "Enter a name, an email address or a telephone number.",
      ),
    });
  }

  const channel = crmPartnerContactMissingPreferredChannel(parsed.data);
  if (channel) {
    const label = partnerContactChannelLabels[channel][locale];
    issues.push({
      key: channel,
      message: L(
        `Ergänze das Feld „${label}“ für den gewählten Kontaktweg.`,
        `Complete the “${label}” field for the selected contact channel.`,
      ),
    });
  }
  return issues;
}

export function partnerContactConditions(
  kind: string | boolean | undefined,
  preferredChannel: string | boolean | undefined,
): Readonly<Record<string, StudioConditionValue | undefined>> {
  return {
    [partnerContactFieldId("kind")]:
      typeof kind === "string" ? kind || null : undefined,
    [partnerContactFieldId("preferredChannel")]:
      typeof preferredChannel === "string"
        ? preferredChannel || null
        : undefined,
  };
}

type StudioContactEditor = {
  layout: StudioLayout;
  navigation: StudioNavigationState;
  issues: readonly PartnerContactDraftIssue[];
  conditionValues: Readonly<Record<string, StudioConditionValue | undefined>>;
  errorFieldId?: PartnerContactFieldId;
  repairLayout?: boolean;
  onFocusIssue: (fieldId: PartnerContactFieldId) => void;
};

export function PartnerDraftField({
  binding,
  draft,
  locale,
  onChange,
  label: overrideLabel,
  helpText,
  issue,
  editable = true,
}: {
  binding: string;
  draft: Draft;
  locale: Locale;
  onChange: (draft: Draft) => void;
  label?: string;
  helpText?: string;
  issue?: string;
  editable?: boolean;
}) {
  const prefix = useId();
  const field = forms[draft.section].find(({ key }) => key === binding);
  if (!field) return null;
  const label = overrideLabel ?? textFor(locale, field.label);
  const id = prefix + field.key;
  const helpId = helpText ? `${id}-help` : undefined;
  const issueId = issue ? `${id}-issue` : undefined;
  const describedBy =
    [helpId, issueId].filter(Boolean).join(" ") || undefined;
  const val = draft.fields[field.key];
  const update = (value: string | boolean) =>
    onChange({
      ...draft,
      fields: { ...draft.fields, [field.key]: value },
    });
  const constraints = {
    id,
    disabled: !editable,
    "aria-invalid": Boolean(issue) || undefined,
    "aria-describedby": describedBy,
  };

  return (
    <div key={field.key}>
      <label
        htmlFor={id}
        className={
          field.type === "checkbox"
            ? "flex min-h-11 items-center gap-2"
            : "grid gap-1"
        }
      >
        {field.type === "checkbox" && (
          <input
            {...constraints}
            type="checkbox"
            checked={Boolean(val)}
            onChange={(event) => update(event.target.checked)}
          />
        )}
        <span>{label}</span>
        {field.options ? (
          <select
            {...constraints}
            value={String(val)}
            required={field.required}
            onChange={(event) => update(event.target.value)}
            className="min-h-11 rounded border border-border bg-background px-2"
          >
            <option value="">
              {textFor(locale, ["Auswählen", "Choose"])}
            </option>
            {Object.entries(field.options).map(([key, option]) => (
              <option key={key} value={key}>
                {textFor(locale, option)}
              </option>
            ))}
          </select>
        ) : field.type !== "checkbox" ? (
          <Input
            {...constraints}
            type={field.type ?? "text"}
            value={String(val)}
            required={field.required}
            onChange={(event) => update(event.target.value)}
          />
        ) : null}
      </label>
      {helpText && (
        <p className="field-hint" id={helpId}>
          {helpText}
        </p>
      )}
      {issue && (
        <p className="text-sm text-destructive" id={issueId}>
          {issue}
        </p>
      )}
    </div>
  );
}

export function PartnerEditor({
  draft,
  locale,
  saving,
  onChange,
  onSubmit,
  onCancel,
  studio,
}: {
  draft: Draft;
  locale: Locale;
  saving: boolean;
  onChange: (draft: Draft) => void;
  onSubmit: () => void;
  onCancel: () => void;
  studio?: StudioContactEditor;
}) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }
  function renderField(
    field: Field,
    label?: string,
    helpText?: string,
    editable = true,
  ) {
    return (
      <PartnerDraftField
        key={field.key}
        binding={field.key}
        draft={draft}
        locale={locale}
        onChange={onChange}
        label={label}
        helpText={helpText}
        issue={studio?.issues.find(({ key }) => key === field.key)?.message}
        editable={editable}
      />
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={submit}
      noValidate={Boolean(studio)}
      data-crm-studio-editor={studio ? "" : undefined}
    >
      {studio?.repairLayout && (
        <Alert kind="warning">
          {textFor(locale, [
            "Der Kontaktentwurf wird im Standardlayout angezeigt, damit du das fehlerhafte Feld erreichen kannst.",
            "The contact draft is shown in the standard layout so you can reach the field with an error.",
          ])}
        </Alert>
      )}
      {studio && studio.issues.length > 0 && (
        <Alert kind="error">
          <p>
            {textFor(locale, ["Prüfe deine Eingaben.", "Review your entries."])}
          </p>
          <ul className="mt-1">
            {studio.issues.map((issue) => (
              <li key={issue.key + issue.message}>
                <button
                  type="button"
                  className="text-start underline"
                  onClick={() =>
                    studio.onFocusIssue(partnerContactFieldId(issue.key))
                  }
                >
                  {issue.message}
                </button>
              </li>
            ))}
          </ul>
        </Alert>
      )}
      <fieldset
        disabled={saving}
        className={studio ? "min-w-0" : "grid gap-3 md:grid-cols-2"}
      >
        {studio ? (
          <StudioLayoutRuntime
            layout={studio.layout}
            view={partnerContactStudioView}
            locale={locale}
            mode={draft.recordId ? "edit" : "create"}
            navigation={studio.navigation}
            conditionValues={studio.conditionValues}
            errorFieldId={studio.errorFieldId}
            canRead={(field) => field.readPermission === "crm.read"}
            canWrite={(field) => field.writePermission === "crm.write"}
            renderField={(node, field, editable) => {
              const definition = forms.contacts.find(
                ({ key }) => key === field.binding,
              );
              return (
                definition &&
                renderField(
                  definition,
                  node.label ?? field.label[locale],
                  node.helpText ?? field.helpText?.[locale],
                  editable,
                )
              );
            }}
          />
        ) : (
          forms[draft.section].map((field) => renderField(field))
        )}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {textFor(locale, ["Speichern", "Save"])}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onCancel}
        >
          {textFor(locale, ["Abbrechen", "Cancel"])}
        </Button>
      </div>
    </form>
  );
}

export function childLabel(
  locale: Locale,
  section: "addresses" | "contacts",
  child: PartnerChild,
) {
  const role = forms[section][0]!.options?.[child.kind];
  const name =
    section === "addresses"
      ? [child.label, child.street, child.city].filter(Boolean).join(" · ")
      : child.name ||
        [child.firstName, child.lastName].filter(Boolean).join(" ") ||
        child.email ||
        child.phone ||
        child.mobile;
  return [role ? textFor(locale, role) : child.kind, name]
    .filter(Boolean)
    .join(" · ");
}
