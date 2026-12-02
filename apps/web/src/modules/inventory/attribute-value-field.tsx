import { useId, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  attributeLocale,
  localizedAttributeText,
  technicalUnit,
  technicalUnits,
  validateAttributeValue,
  type AttributeValue,
  type AttributeValueIssue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import { labelFor, type AttributeDefinition } from "./attribute-api";
import styles from "./attributes.module.css";

type ValueDefinition = Pick<
  AttributeDefinition,
  | "kind"
  | "unitCode"
  | "options"
  | "translatable"
  | "minNumeric"
  | "maxNumeric"
  | "precision"
  | "maxLength"
  | "minOptions"
  | "maxOptions"
>;

export function attributeIssueLabel(
  issue: AttributeValueIssue,
  locale: Locale,
) {
  const de = locale === "de";
  switch (issue) {
    case "format":
    case "type":
      return de ? "Prüfe das Format des Werts." : "Check the value format.";
    case "range":
      return de
        ? "Der Wert liegt außerhalb des zulässigen Bereichs."
        : "The value is outside the permitted range.";
    case "precision":
      return de
        ? "Der Wert hat zu viele Nachkommastellen."
        : "The value has too many decimal places.";
    case "length":
      return de ? "Der Text ist zu lang." : "The text is too long.";
    case "translation":
      return de
        ? "Dieses Merkmal unterstützt keine Übersetzungen."
        : "This attribute does not support translations.";
    case "options":
      return de
        ? "Prüfe die ausgewählten Optionen und ihre Anzahl."
        : "Check the selected options and their number.";
    case "inactive-option":
      return de
        ? "Eine ausgewählte Option ist inaktiv."
        : "A selected option is inactive.";
    case "unit":
      return de
        ? "Die Maßeinheit passt nicht zu diesem Merkmal."
        : "The unit is incompatible with this attribute.";
    case "inexact-unit":
      return de
        ? "Der Wert lässt sich nicht exakt in die Vorgabeeinheit umrechnen."
        : "The value cannot be converted exactly to the reference unit.";
  }
}

export function AddAttributeLanguage({
  locale,
  existing,
  onAdd,
  disabled,
}: {
  locale: Locale;
  existing: string[];
  onAdd: (locale: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const de = locale === "de";
  const [language, setLanguage] = useState("");
  const code = language.trim().toLowerCase();
  return existing.length < 16 ? (
    <div className={styles.actions}>
      <Field>
        <FieldLabel htmlFor={id}>
          {de ? "Sprachcode" : "Language code"}
        </FieldLabel>
        <Input
          id={id}
          value={language}
          maxLength={29}
          placeholder="de, en, fr-ca"
          disabled={disabled}
          onChange={(event) => setLanguage(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      </Field>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={
          disabled ||
          existing.includes(code) ||
          !attributeLocale.safeParse(code).success
        }
        onClick={() => {
          onAdd(code);
          setLanguage("");
        }}
      >
        {de ? "Übersetzung hinzufügen" : "Add translation"}
      </Button>
    </div>
  ) : null;
}

export function attributeValueLabel(
  value: AttributeValue | null,
  definition: Pick<AttributeDefinition, "options">,
  locale: Locale,
  fallbackLocale?: string,
) {
  const de = locale === "de";
  if (value === null) return de ? "Nicht angegeben" : "Not specified";
  if ("text" in value) {
    const localized = localizedAttributeText(
      value.text,
      value.translations ?? {},
      locale,
      fallbackLocale,
    );
    return localized || (de ? "Leerer Text" : "Empty text");
  }
  if ("boolean" in value)
    return value.boolean ? (de ? "Ja" : "Yes") : de ? "Nein" : "No";
  if ("optionIds" in value) {
    if (!value.optionIds.length)
      return de ? "Leere Auswahl" : "Empty selection";
    return value.optionIds
      .map((id) => {
        const option = definition.options.find((item) => item.id === id);
        if (!option) return de ? "Unbekannte Option" : "Unknown option";
        const label = labelFor(option, locale, fallbackLocale);
        return option.active
          ? label
          : label + (de ? " (inaktiv)" : " (inactive)");
      })
      .join(", ");
  }
  return value.kind === "measurement"
    ? value.number +
        " " +
        (technicalUnit(value.unitCode)?.symbol ?? value.unitCode)
    : value.number;
}

export function AttributeValueField({
  label,
  definition,
  value,
  persisted,
  onChange,
  locale,
  required,
  disabled,
  errorId,
  fallbackLocale,
}: {
  label: string;
  definition: ValueDefinition;
  value: AttributeValue | null;
  persisted?: AttributeValue | null;
  onChange: (value: AttributeValue | null) => void;
  locale: Locale;
  required?: boolean;
  disabled?: boolean;
  errorId?: string;
  fallbackLocale?: string;
}) {
  const id = useId();
  const de = locale === "de";
  const retained =
    persisted && "optionIds" in persisted ? persisted.optionIds : [];
  const checked =
    value === null
      ? null
      : validateAttributeValue(value, definition, retained).issue;
  const describedBy =
    [checked ? id + "-invalid" : undefined, errorId]
      .filter(Boolean)
      .join(" ") || undefined;
  const state = {
    disabled,
    "aria-invalid": !!checked || undefined,
    "aria-describedby": describedBy,
  };
  const fullLabel = required
    ? label + (de ? " (Pflichtmerkmal)" : " (required)")
    : label;
  const kind = definition.kind;
  let control;
  if (kind === "multi") {
    const selected = value && "optionIds" in value ? value.optionIds : [];
    control = (
      <fieldset className={styles.box} {...state}>
        <legend>{fullLabel}</legend>
        {definition.options
          .filter((option) => option.active || selected.includes(option.id))
          .map((option) => (
            <label key={option.id} className={styles.check}>
              <input
                type="checkbox"
                checked={selected.includes(option.id)}
                disabled={
                  disabled || (!option.active && !selected.includes(option.id))
                }
                onChange={(event) =>
                  onChange({
                    kind,
                    optionIds: event.currentTarget.checked
                      ? [...selected, option.id]
                      : selected.filter((id) => id !== option.id),
                  })
                }
              />
              <span>
                {labelFor(option, locale, fallbackLocale)}
                {!option.active && (de ? " (inaktiv)" : " (inactive)")}
              </span>
            </label>
          ))}
        {value === null && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange({ kind, optionIds: [] })}
          >
            {de ? "Leere Auswahl setzen" : "Set empty selection"}
          </Button>
        )}
      </fieldset>
    );
  } else if (kind === "single") {
    const selected =
      value && "optionIds" in value ? (value.optionIds[0] ?? "") : "";
    control = (
      <Field>
        <FieldLabel htmlFor={id}>{fullLabel}</FieldLabel>
        <select
          id={id}
          className="input"
          value={selected}
          aria-required={required}
          {...state}
          onChange={(event) =>
            onChange(
              event.currentTarget.value
                ? { kind, optionIds: [event.currentTarget.value] }
                : null,
            )
          }
        >
          <option value="">{de ? "Nicht angegeben" : "Not specified"}</option>
          {definition.options
            .filter((option) => option.active || option.id === selected)
            .map((option) => (
              <option
                key={option.id}
                value={option.id}
                disabled={!option.active}
              >
                {labelFor(option, locale, fallbackLocale)}
                {!option.active && (de ? " (inaktiv)" : " (inactive)")}
              </option>
            ))}
        </select>
      </Field>
    );
  } else if (kind === "boolean") {
    control = (
      <Field>
        <FieldLabel htmlFor={id}>{fullLabel}</FieldLabel>
        <select
          id={id}
          className="input"
          value={value && "boolean" in value ? String(value.boolean) : ""}
          aria-required={required}
          {...state}
          onChange={(event) => {
            const next = event.currentTarget.value;
            onChange(next === "" ? null : { kind, boolean: next === "true" });
          }}
        >
          <option value="">{de ? "Nicht angegeben" : "Not specified"}</option>
          <option value="true">{de ? "Ja" : "Yes"}</option>
          <option value="false">{de ? "Nein" : "No"}</option>
        </select>
      </Field>
    );
  } else if (kind === "text" || kind === "multiline") {
    const text = value && "text" in value ? value.text : "";
    const translations =
      value && "translations" in value ? (value.translations ?? {}) : {};
    const TextControl = kind === "multiline" ? Textarea : Input;
    control = (
      <>
        <Field>
          <FieldLabel htmlFor={id}>{fullLabel}</FieldLabel>
          <TextControl
            id={id}
            value={text}
            aria-required={required}
            {...state}
            onChange={(event) =>
              onChange({ kind, text: event.currentTarget.value, translations })
            }
          />
        </Field>
        {value === null && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange({ kind, text: "" })}
          >
            {de ? "Leeren Text setzen" : "Set empty text"}
          </Button>
        )}
        {definition.translatable && (
          <details className={styles.box}>
            <summary>{de ? "Wertübersetzungen" : "Value translations"}</summary>
            {Object.entries(translations).map(([code, translation]) => (
              <div key={code} className={styles.stack}>
                <Field>
                  <FieldLabel htmlFor={id + "-" + code}>
                    {de ? "Text" : "Text"} ({code})
                  </FieldLabel>
                  <TextControl
                    id={id + "-" + code}
                    value={translation}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange({
                        kind,
                        text,
                        translations: {
                          ...translations,
                          [code]: event.currentTarget.value,
                        },
                      })
                    }
                  />
                </Field>
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => {
                      const rest = { ...translations };
                      delete rest[code];
                      onChange({ kind, text, translations: rest });
                    }}
                  >
                    {de ? "Übersetzung entfernen" : "Remove translation"} (
                    {code})
                  </Button>
                </div>
              </div>
            ))}
            <AddAttributeLanguage
              locale={locale}
              existing={Object.keys(translations)}
              disabled={disabled}
              onAdd={(code) =>
                onChange({
                  kind,
                  text,
                  translations: { ...translations, [code]: "" },
                })
              }
            />
          </details>
        )}
      </>
    );
  } else {
    const number = value && "number" in value ? value.number : "";
    const unitCode =
      value && value.kind === "measurement"
        ? value.unitCode
        : (definition.unitCode ?? "");
    const dimension = technicalUnit(definition.unitCode ?? "")?.dimension;
    control = (
      <div className={styles.fields}>
        <Field>
          <FieldLabel htmlFor={id}>{fullLabel}</FieldLabel>
          <Input
            id={id}
            inputMode={kind === "integer" ? "numeric" : "decimal"}
            value={number}
            aria-required={required}
            {...state}
            onChange={(event) => {
              const next = event.currentTarget.value.replace(",", ".");
              onChange(
                next === ""
                  ? null
                  : kind === "measurement"
                    ? { kind, number: next, unitCode }
                    : { kind, number: next },
              );
            }}
          />
        </Field>
        {kind === "measurement" && (
          <Field>
            <FieldLabel htmlFor={id + "-unit"}>
              {de ? "Maßeinheit" : "Unit of measure"}
            </FieldLabel>
            <select
              id={id + "-unit"}
              className="input"
              value={unitCode}
              disabled={disabled}
              onChange={(event) =>
                onChange({ kind, number, unitCode: event.currentTarget.value })
              }
            >
              {!unitCode && (
                <option value="">
                  {de ? "Einheit wählen" : "Choose a unit"}
                </option>
              )}
              {technicalUnits
                .filter((unit) => unit.dimension === dimension)
                .map((unit) => (
                  <option key={unit.code} value={unit.code}>
                    {unit.symbol}
                  </option>
                ))}
            </select>
          </Field>
        )}
      </div>
    );
  }

  return (
    <div className={styles.stack}>
      {control}
      {value !== null && kind !== "single" && kind !== "boolean" && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            {de ? "Wert entfernen" : "Clear value"}
          </Button>
        </div>
      )}
      {checked && (
        <div id={id + "-invalid"}>
          <Alert kind="error">{attributeIssueLabel(checked, locale)}</Alert>
        </div>
      )}
    </div>
  );
}
