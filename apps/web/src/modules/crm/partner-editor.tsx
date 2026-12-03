"use client";

import { useId, type FormEvent } from "react";
import { Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";

export type PartnerRow = {
  id: string;
  name: string;
  kind: "business" | "person" | null;
  roles: string[];
  blockedAt: string | null;
  version: number;
  updatedAt: string;
};
type PartnerChild = {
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
  contacts: [
    {
      key: "kind",
      label: ["Funktion", "Function"],
      required: true,
      options: {
        contact: ["Ansprechpartner", "Contact"],
        general: ["Allgemein", "General"],
        sales: ["Vertrieb", "Sales"],
        purchasing: ["Einkauf", "Purchasing"],
        accounting: ["Buchhaltung", "Accounting"],
        inside_sales: ["Innendienst", "Inside sales"],
        support: ["Support", "Support"],
      },
    },
    { key: "name", label: ["Anzeigename", "Display name"] },
    { key: "salutation", label: ["Anrede", "Salutation"] },
    { key: "title", label: ["Titel", "Title"] },
    { key: "firstName", label: ["Vorname", "First name"] },
    { key: "lastName", label: ["Nachname", "Last name"] },
    { key: "department", label: ["Abteilung", "Department"] },
    { key: "jobTitle", label: ["Position", "Job title"] },
    { key: "email", label: ["E-Mail", "Email"], type: "email" },
    { key: "phone", label: ["Telefon", "Phone"], type: "tel" },
    { key: "mobile", label: ["Mobil", "Mobile"], type: "tel" },
    {
      key: "preferredChannel",
      label: ["Bevorzugter Kontaktweg", "Preferred contact channel"],
      options: {
        email: ["E-Mail", "Email"],
        phone: ["Telefon", "Phone"],
        mobile: ["Mobil", "Mobile"],
      },
    },
    {
      key: "preferred",
      label: ["Bevorzugter Ansprechpartner", "Preferred contact"],
      type: "checkbox",
    },
  ],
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

export function partnerChange(draft: Draft, partner: Partner) {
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
  const clean = Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [
      field,
      value === "" && field !== "postalCode" ? null : value,
    ]),
  );
  return section === "addresses"
    ? { version, operation: "save_address", id: recordId, address: clean }
    : { version, operation: "save_contact", id: recordId, contact: clean };
}

export function PartnerEditor({
  draft,
  locale,
  saving,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: Draft;
  locale: Locale;
  saving: boolean;
  onChange: (draft: Draft) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const prefix = useId();
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }
  return (
    <form className="space-y-4" onSubmit={submit}>
      <fieldset disabled={saving} className="grid gap-3 md:grid-cols-2">
        {forms[draft.section].map((field) => {
          const id = prefix + field.key;
          const val = draft.fields[field.key];
          const update = (value: string | boolean) =>
            onChange({
              ...draft,
              fields: { ...draft.fields, [field.key]: value },
            });
          return (
            <label
              key={field.key}
              htmlFor={id}
              className={
                field.type === "checkbox"
                  ? "flex min-h-11 items-center gap-2"
                  : "grid gap-1"
              }
            >
              {field.type === "checkbox" && (
                <input
                  id={id}
                  type="checkbox"
                  checked={Boolean(val)}
                  onChange={(event) => update(event.target.checked)}
                />
              )}
              <span>{textFor(locale, field.label)}</span>
              {field.options ? (
                <select
                  id={id}
                  value={String(val)}
                  required={field.required}
                  onChange={(event) => update(event.target.value)}
                  className="min-h-11 rounded border border-border bg-background px-2"
                >
                  <option value="">
                    {textFor(locale, ["Auswählen", "Choose"])}
                  </option>
                  {Object.entries(field.options).map(([key, label]) => (
                    <option key={key} value={key}>
                      {textFor(locale, label)}
                    </option>
                  ))}
                </select>
              ) : field.type !== "checkbox" ? (
                <Input
                  id={id}
                  type={field.type ?? "text"}
                  value={String(val)}
                  required={field.required}
                  onChange={(event) => update(event.target.value)}
                />
              ) : null}
            </label>
          );
        })}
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
