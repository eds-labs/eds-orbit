"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { ApiError, api } from "@/lib/api";
import {
  erpCountryCodes,
  isErpCountryCode,
} from "../../../../../packages/module-contracts/src/countries";
import {
  salesTaxContext,
  type SalesLineTaxEvidence,
  type SalesTaxContext,
} from "../../../../../packages/schemas/src/sales-tax";
import type { Localize } from "./offer-suggestions";
import type {
  salesTaxPreviewInput,
  salesTaxPreviewView,
} from "../../../../../packages/schemas/src/sales-tax";
import type { z } from "zod";

type PreviewInput = z.input<typeof salesTaxPreviewInput>;
type Preview = z.output<typeof salesTaxPreviewView>;
export type TaxPosition = PreviewInput["lines"][number] & {
  taxEvidence?: SalesLineTaxEvidence | undefined;
};

export function taxDocumentMessage(code: string, L: Localize) {
  switch (code) {
    case "SALES_TAX_RATE_MISSING":
      return L(
        "Für eine Artikelposition fehlt der gültige Steuersatz. Prüfe Steuerklasse, Land und Stichtag.",
        "A line is missing a valid tax rate. Check its class, country and date.",
      );
    case "SALES_TAX_REVIEW_REQUIRED":
      return L(
        "Ein Steuersatz wurde geändert. Übernimm die aktuellen Sätze und speichere den Entwurf erneut.",
        "A tax rate changed. Apply the current rates and save the draft again.",
      );
    case "SALES_TAX_EXEMPT_VAT_ID_REQUIRED":
      return L(
        "Für den Kunden fehlt eine verwendbare USt-IdNr. eines anderen Mitgliedstaats.",
        "The customer needs a VAT ID from another member state.",
      );
    case "SALES_TAX_EXEMPT_GOODS_REQUIRED":
      return L(
        "Dieser Steuerfall lässt sich nur für Warenpositionen verwenden.",
        "This tax treatment is available for goods lines only.",
      );
    default:
      return undefined;
  }
}

export function previewTaxPosition(line: {
  id: string;
  source: string;
  taxBasisPoints: number;
  taxEvidence?: SalesLineTaxEvidence | undefined;
}): TaxPosition {
  const [kind, id] = line.source.split(":");
  return {
    id: line.id,
    taxBasisPoints: Number.isFinite(line.taxBasisPoints)
      ? line.taxBasisPoints
      : 0,
    ...(id && kind === "stock" && { itemId: id }),
    ...(id && (kind === "article" || kind === "bundle") && { articleId: id }),
    ...(line.taxEvidence && { taxEvidence: line.taxEvidence }),
  };
}

export function DocumentTaxFields({
  base,
  value,
  suggestedCountry,
  destination,
  reference,
  businessType,
  lines,
  disabled,
  allowExemptions = true,
  L,
  onChange,
  onApply,
}: {
  base: string;
  value: SalesTaxContext | null;
  suggestedCountry: string | undefined;
  destination?: PreviewInput["destination"];
  reference: PreviewInput["reference"] | undefined;
  businessType?: PreviewInput["businessType"];
  lines: TaxPosition[];
  disabled?: boolean;
  allowExemptions?: boolean;
  L: Localize;
  onChange: (value: SalesTaxContext | null) => void;
  onApply: (lines: Preview["lines"]) => void;
}) {
  const id = useId();
  const locale = L("de", "en");
  const countries = useMemo(() => {
    const display = new Intl.DisplayNames(locale, { type: "region" });
    return erpCountryCodes
      .map((code) => ({ code, name: display.of(code) ?? code }))
      .sort((left, right) => left.name.localeCompare(right.name, locale));
  }, [locale]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [reviewedRequest, setReviewedRequest] = useState<string>();
  const payload = {
    taxContext: value,
    reference,
    destination,
    businessType,
    lines: lines.map(({ taxEvidence: _taxEvidence, ...line }) => line),
  };
  const key = JSON.stringify(payload);
  const current = useRef(key);
  current.current = key;
  const patchTax = (patch: Partial<SalesTaxContext>) => {
    setError(undefined);
    onChange({
      countryCode:
        suggestedCountry && isErpCountryCode(suggestedCountry)
          ? suggestedCountry
          : "",
      on: new Date().toISOString().slice(0, 10),
      ...value,
      ...patch,
    });
  };
  async function apply() {
    if (!reference || !salesTaxContext.safeParse(value).success) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api<Preview>(base + "/tax-preview", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (current.current !== key) return;
      const rates = new Map(result.lines.map((line) => [line.id, line]));
      setReviewedRequest(
        JSON.stringify({
          ...payload,
          lines: payload.lines.map((line) => ({
            ...line,
            taxBasisPoints:
              rates.get(line.id)?.taxBasisPoints ?? line.taxBasisPoints,
          })),
        }),
      );
      onApply(result.lines);
    } catch (failure) {
      if (current.current !== key) return;
      setError(
        failure instanceof ApiError
          ? (taxDocumentMessage(failure.code, L) ??
              L(
                "Steuerfall und Lieferziel prüfen.",
                "Check the tax treatment and destination.",
              ))
          : L(
              "Steuersätze konnten nicht geladen werden.",
              "Could not load tax rates.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }

  const treatment = value?.treatment ?? "taxable";
  const missing = lines.flatMap(({ taxEvidence }, index) =>
    taxEvidence?.status === "missing" &&
    taxEvidence.countryCode === value?.countryCode &&
    taxEvidence.on === value?.on
      ? [index + 1]
      : [],
  );
  return (
    <fieldset className="work-stack" disabled={disabled || busy}>
      <legend>{L("Umsatzsteuer", "VAT")}</legend>
      <label htmlFor={id + "-mode"}>
        {L("Steuerfall", "Tax treatment")}
        <select
          id={id + "-mode"}
          value={value ? treatment : "manual"}
          onChange={(event) => {
            const mode = event.currentTarget.value;
            if (mode === "manual") onChange(null);
            else patchTax({ treatment: mode as SalesTaxContext["treatment"] });
          }}
        >
          <option value="manual">
            {L("Manuelle Steuersätze", "Manual tax rates")}
          </option>
          <option value="taxable">
            {L("Steuerland anwenden", "Apply tax jurisdiction")}
          </option>
          {allowExemptions && (
            <>
              <option value="intra_community">
                {L(
                  "Innergemeinschaftliche B2B-Lieferung",
                  "Intra-EU B2B supply",
                )}
              </option>
              <option value="export">
                {L("Ausfuhrlieferung", "Export of goods")}
              </option>
            </>
          )}
        </select>
      </label>
      {value && (
        <>
          <div className="work-inline">
            <label htmlFor={id + "-country"}>
              {treatment === "taxable"
                ? L("Steuerland", "Tax country")
                : L("Bestätigtes Lieferland", "Confirmed delivery country")}
              <select
                id={id + "-country"}
                value={value.countryCode}
                onChange={(event) =>
                  patchTax({ countryCode: event.currentTarget.value })
                }
              >
                <option value="">{L("Land wählen", "Choose country")}</option>
                {countries.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {name} ({code})
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor={id + "-date"}>
              {L("Steuerstichtag", "Tax date")}
              <Input
                id={id + "-date"}
                type="date"
                value={value.on}
                onChange={(event) =>
                  patchTax({ on: event.currentTarget.value })
                }
              />
            </label>
          </div>
          {treatment !== "taxable" && (
            <label htmlFor={id + "-dispatch"}>
              <input
                id={id + "-dispatch"}
                type="checkbox"
                checked={value.dispatchCountry === "DE"}
                onChange={(event) =>
                  patchTax({
                    dispatchCountry: event.currentTarget.checked
                      ? "DE"
                      : undefined,
                  })
                }
              />
              {L(
                "Warenversand aus Deutschland bestätigen",
                "Confirm dispatch from Germany",
              )}
            </label>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              !reference ||
              !salesTaxContext.safeParse(value).success ||
              (treatment !== "taxable" && value.dispatchCountry !== "DE")
            }
            onClick={apply}
          >
            {L(
              "Steuerfall bestätigen und Sätze übernehmen",
              "Confirm tax treatment and apply rates",
            )}
          </Button>
        </>
      )}
      {value && missing.length > 0 && (
        <Alert kind="warning">
          {treatment === "taxable"
            ? `${L("Ländersatz fehlt für Position", "Country rate missing for line")} ${missing.join(", ")}.`
            : taxDocumentMessage("SALES_TAX_EXEMPT_VAT_ID_REQUIRED", L)}
        </Alert>
      )}
      {value && treatment !== "taxable" && (
        <span>
          {L(
            "Die steuerfreie Rechnung setzt einen bestätigten Nachweis voraus.",
            "A tax-exempt invoice requires verified evidence.",
          )}
        </span>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {reviewedRequest === key && missing.length === 0 && (
        <span role="status">
          {L("Steuersätze geprüft.", "Tax rates checked.")}
        </span>
      )}
    </fieldset>
  );
}
