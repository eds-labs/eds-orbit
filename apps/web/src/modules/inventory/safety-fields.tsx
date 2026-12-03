import { useId, type ReactNode } from "react";
import { Field, FieldLabel, Input, Textarea } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { z } from "zod";
import type { safetyContact } from "../../../../../packages/schemas/src/inventory-safety.ts";
import styles from "./safety-panel.module.css";

export const safetyCopy = (locale: Locale) => (de: string, en: string) =>
  locale === "de" ? de : en;

type ChoiceField<T extends string> = {
  label: string;
  value: T | "";
  onChange: (value: T | "") => void;
  children: ReactNode;
  empty?: string;
};

export function Choice<T extends string>({
  label,
  value,
  onChange,
  children,
  empty,
}: ChoiceField<T>) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        id={id}
        className="input"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as T | "")}
      >
        {empty !== undefined && <option value="">{empty}</option>}
        {children}
      </select>
    </Field>
  );
}

export function TextField({
  label,
  value,
  onChange,
  maxLength,
  type,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  type?: "text" | "date" | "datetime-local" | "search";
  multiline?: boolean;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <Textarea
          id={id}
          value={value}
          maxLength={maxLength}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      ) : (
        <Input
          id={id}
          value={value}
          type={type}
          maxLength={maxLength}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </Field>
  );
}

export function ContactDetails({
  contact,
  locale,
}: {
  contact: z.infer<typeof safetyContact>;
  locale: Locale;
}) {
  const L = safetyCopy(locale);
  const missing = L("Fehlt", "Missing");
  return (
    <dl className={styles.facts}>
      <div>
        <dt>{L("Name", "Name")}</dt>
        <dd>{contact.name || missing}</dd>
      </div>
      <div>
        <dt>{L("Straße und Hausnummer", "Street and number")}</dt>
        <dd>
          {[contact.street, contact.houseNumber].filter(Boolean).join(" ") ||
            missing}
        </dd>
      </div>
      <div>
        <dt>{L("Postleitzahl und Ort", "Postal code and city")}</dt>
        <dd>
          {[contact.postalCode, contact.city].filter(Boolean).join(" ") ||
            missing}
        </dd>
      </div>
      <div>
        <dt>{L("Land", "Country")}</dt>
        <dd>{contact.countryCode || missing}</dd>
      </div>
      <div>
        <dt>{L("Geschäftliche E-Mail", "Business email")}</dt>
        <dd>{contact.email || missing}</dd>
      </div>
    </dl>
  );
}
