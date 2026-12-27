"use client";

import { DateField } from "@/components/ui/date-field";
import { Alert, Input } from "@/components/ui/primitives";
import {
  PricingField as Field,
  pricingControl,
} from "@/components/erp/sales-pricing-editors";
import type { Locale } from "@/lib/i18n";
import { formatPriceQuantity } from "@/platform/ui/price-format";
import type { ArticlePriceTaxPreview } from "../../../../../packages/schemas/src/sales-article-prices";
import { CountryOptions } from "./article-master-fields";
import styles from "./article-pricing.module.css";

export function ArticlePriceTaxControls({
  locale,
  mode,
  countryCode,
  on,
  manualText,
  invalidManual,
  status,
  basisPoints,
  updating,
  disabled,
  onMode,
  onCountry,
  onDate,
  onManualText,
}: {
  locale: Locale;
  mode: ArticlePriceTaxPreview["mode"];
  countryCode: string;
  on: string;
  manualText: string;
  invalidManual: boolean;
  status?: ArticlePriceTaxPreview["status"];
  basisPoints: number | null;
  updating: boolean;
  disabled: boolean;
  onMode: (mode: ArticlePriceTaxPreview["mode"]) => void;
  onCountry: (country: string) => void;
  onDate: (on: string) => void;
  onManualText: (text: string) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const messages = {
    manual_required: L(
      "Gib einen Prozentsatz für die manuelle Vorschau ein.",
      "Enter a rate for the manual VAT preview.",
    ),
    missing_country: L(
      "Wähle ein Steuerland oder hinterlege das Land in den Unternehmensdaten.",
      "Select a tax country or configure the company country.",
    ),
    missing_class: L(
      "Ordne dem Artikel eine Steuerklasse zu, um den Ländersatz zu ermitteln.",
      "Assign a tax class to the article to look up a country rate.",
    ),
    missing_rate: L(
      "Für diese Steuerklasse gibt es am gewählten Stichtag keinen gültigen Ländersatz.",
      "No valid rate exists for this tax class, country and date.",
    ),
    ambiguous: L(
      "Für dieses Land kommen mehrere Sätze infrage. Hinterlege den zutreffenden Satz in der Steuersatzverwaltung.",
      "Several rates apply in this country. Choose the appropriate rate in VAT rates.",
    ),
  };
  return (
    <fieldset
      className={styles.taxPreview}
      aria-busy={updating || undefined}
      disabled={disabled}
    >
      <legend>
        {L("Umsatzsteuer für die Preisvorschau", "VAT for price preview")}
      </legend>
      <div className={styles.priceFields}>
        <Field name={L("Steuerberechnung", "VAT calculation")}>
          <select
            className={pricingControl}
            value={mode}
            onChange={(event) =>
              onMode(
                event.currentTarget.value === "manual" ? "manual" : "automatic",
              )
            }
          >
            <option value="automatic">
              {L(
                "Ländersatz automatisch ermitteln",
                "Apply country rate automatically",
              )}
            </option>
            <option value="manual">
              {L("Manuelle Steuervorschau", "Manual VAT preview")}
            </option>
          </select>
        </Field>
        {mode === "automatic" ? (
          <>
            <Field name={L("Steuerland", "Tax country")}>
              <select
                className={pricingControl}
                value={countryCode}
                onChange={(event) => onCountry(event.currentTarget.value)}
              >
                <option value="">{L("Land wählen", "Select country")}</option>
                <CountryOptions locale={locale} />
              </select>
            </Field>
            <DateField
              label={L("Steuerstichtag", "VAT date")}
              locale={locale}
              value={on}
              onChange={(event) => onDate(event.currentTarget.value)}
            />
          </>
        ) : (
          <Field
            name={L(
              "Manueller Steuersatz für Vorschau (%)",
              "Manual VAT rate for preview (%)",
            )}
          >
            <Input
              inputMode="decimal"
              maxLength={6}
              value={manualText}
              aria-invalid={invalidManual || undefined}
              onChange={(event) => onManualText(event.currentTarget.value)}
            />
          </Field>
        )}
      </div>
      {invalidManual ? (
        <Alert kind="error">
          {L(
            "Gib einen Steuersatz zwischen 0 und 100 % mit höchstens zwei Nachkommastellen ein.",
            "Enter a VAT rate between 0 and 100% with up to two decimal places.",
          )}
        </Alert>
      ) : updating ? (
        <small role="status">
          {L("Steuersatz wird ermittelt …", "Updating VAT rate…")}
        </small>
      ) : status && status in messages ? (
        <Alert
          kind={
            status === "ambiguous" || status === "missing_rate"
              ? "warning"
              : "info"
          }
        >
          {messages[status as keyof typeof messages]}
        </Alert>
      ) : (
        basisPoints !== null && (
          <small role="status">
            {mode === "manual"
              ? L("Manuelle Steuervorschau", "Manual VAT preview")
              : L("Ermittelter Ländersatz", "Resolved country rate")}{" "}
            · {formatPriceQuantity(String(basisPoints / 100), locale)} %
          </small>
        )
      )}
    </fieldset>
  );
}
