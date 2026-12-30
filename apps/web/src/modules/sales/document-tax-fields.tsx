"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/primitives";
import { ApiError, api } from "@/lib/api";
import type {
  SalesLineTaxEvidence,
  SalesTaxContext,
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
    case "SALES_SHIPPING_CHANGES_PAUSED":
      return L("Änderungen an Frachtvereinbarungen sind vorübergehend pausiert.", "Changes to freight agreements are temporarily paused.");

    case "SALES_SHIPPING_CURRENCY_MISMATCH":
      return L("Die Währung der Versandart muss zur Auftragswährung passen.", "The shipping method currency must match the order currency.");
    case "SALES_SHIPPING_TAX_UNRESOLVED":
      return L("Die Umsatzsteuer für den Versand ist nicht eindeutig. Prüfe die Steuersätze oder hinterlege eine passende Steuerklasse für die Versandart.", "Shipping VAT is unclear. Review the rates or configure an appropriate tax class on the shipping method.");
    case "SALES_SHIPPING_AMOUNT_INVALID":
      return L("Der Grundpreis der Versandart passt nicht zur Betragsgenauigkeit der Währung.", "The shipping base price does not match the currency precision.");
    case "SALES_SHIPPING_LINE_LIMIT":
      return L("Der Auftrag kann mit Versandkosten höchstens 99 weitere Positionen enthalten.", "Orders with a shipping charge can have at most 99 other lines.");
    case "SALES_SHIPPING_REVIEW_REQUIRED":
      return L("Die Versandkosten haben sich geändert. Prüfe die Beträge und speichere den Entwurf erneut.", "Shipping charges changed. Review the amounts and save the draft again.");
    case "SALES_TAX_DESTINATION_REQUIRED":
      return L("Ergänze das Liefer- oder Empfängerland.", "Enter the delivery or recipient country.");
    case "SALES_TAX_DISPATCH_REQUIRED":
      return L("Für die Versandart oder den freigegebenen Aussteller fehlt das Versandland.", "The shipping method or approved issuer is missing a dispatch country.");
    case "SALES_TAX_RATE_MISSING":
      return L(
        "Für eine Artikelposition fehlt der gültige Steuersatz. Verwende einen Artikel mit hinterlegter Steuerklasse und einem gültigen Ländersatz.",
        "A line is missing a valid tax rate. Use an article with a configured tax class and country rate.",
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
    case "SALES_TAX_JURISDICTION_MISMATCH":
      return L(
        "Das Steuerland muss bei Inlandsgeschäften dem Land der Lieferung entsprechen.",
        "Use the delivery country for an ordinary domestic supply.",
      );
    case "SALES_TAX_REVERSE_CHARGE_UNSUPPORTED":
      return L(
        "Prüfe die Steuerschuldnerschaft für diese grenzüberschreitende B2B-Dienstleistung. Orbit berechnet dafür keinen automatischen Steuersatz.",
        "Review reverse charge for this cross-border B2B service. Orbit cannot determine its VAT automatically.",
      );
    case "SALES_TAX_OSS_REVIEW_REQUIRED":
      return L(
        "Prüfe die Besteuerung dieses grenzüberschreitenden B2C-Geschäfts einschließlich möglicher OSS-Pflichten.",
        "Review VAT on this cross-border consumer sale, including any OSS obligations.",
      );
    case "SALES_TAX_CROSS_BORDER_REVIEW_REQUIRED":
      return L(
        "Für diesen grenzüberschreitenden Umsatz ist eine fachliche Prüfung erforderlich.",
        "This cross-border transaction needs a tax review.",
      );
    case "SALES_TAX_DIRECT_FULFILLMENT_REVIEW_REQUIRED":
      return L(
        "Direktlieferungen durch Lieferanten erfordern eine fachliche Steuerprüfung.",
        "Supplier-direct shipments require a tax review.",
      );
    case "SALES_CROSS_BORDER_NOT_ENABLED":
      return L(
        "Steuerbefreiungen sind für dieses Projekt noch nicht aktiviert.",
        "VAT exemptions are unavailable for this project.",
      );
    case "SALES_CROSS_BORDER_TAX_CONTEXT_INVALID":
      return L(
        "Prüfe Versandland, Lieferland und Geschäftstyp für den gewählten Steuerfall.",
        "Check the dispatch country, delivery country and business type for this tax treatment.",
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
  destination,
  reference,
  businessType,
  shippingMethodId,
  lines,
  disabled,
  L,
  onChange,
  onApply,
  onReadiness,
}: {
  base: string;
  value: SalesTaxContext | null;
  destination?: PreviewInput["destination"];
  reference: PreviewInput["reference"] | undefined;
  businessType?: PreviewInput["businessType"];
  shippingMethodId?: string | null;
  lines: TaxPosition[];
  disabled?: boolean;
  L: Localize;
  onChange: (value: SalesTaxContext) => void;
  onApply: (lines: Preview["lines"]) => void;
  onReadiness: (ready: boolean) => void;
}) {
  const request = JSON.stringify(reference && destination && lines.length > 0
    ? {
        reference,
        destination,
        businessType,
        shippingMethodId: shippingMethodId || undefined,
        lines: lines.map(({ id, articleId, itemId }) => ({
          id, articleId, itemId, taxBasisPoints: 0,
        })),
      }
    : null);
  const callbacks = useRef({ onChange, onApply, onReadiness, L });
  callbacks.current = { onChange, onApply, onReadiness, L };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (disabled) return;
    callbacks.current.onReadiness(request !== "null" ? false : lines.length === 0);
    setError(undefined);
    if (request === "null") {
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await api<Preview>(base + "/tax-preview", {
          method: "POST",
          body: request,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!result.taxContext) throw new Error("Missing automatic tax context");
        callbacks.current.onChange(result.taxContext);
        callbacks.current.onApply(result.lines);
        callbacks.current.onReadiness(true);
      } catch (failure) {
        if (controller.signal.aborted) return;
        const { L } = callbacks.current;
        setError(
          (failure instanceof ApiError && taxDocumentMessage(failure.code, L)) ||
          L("Umsatzsteuer konnte nicht ermittelt werden.", "Could not determine VAT."),
        );
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [base, disabled, lines.length, request]);

  const missing = lines.flatMap(({ taxEvidence }, index) =>
    taxEvidence?.status === "missing" ? [index + 1] : [],
  );
  return (
    <fieldset className="work-stack">
      <legend>{L("Umsatzsteuer", "VAT")}</legend>
      {value?.automatic && (
        <span>
          {value.dispatchCountry} → {value.countryCode}
          {" · "}
          {value.treatment === "export"
            ? L("Ausfuhrlieferung", "Export of goods")
            : value.treatment === "intra_community"
              ? L("Innergemeinschaftliche B2B-Lieferung", "Intra-EU B2B supply")
              : L("Inlandsbesteuerung", "Domestic VAT")}
        </span>
      )}
      {busy && <span role="status">{L("Umsatzsteuer wird ermittelt …", "Determining VAT…")}</span>}
      {error && <Alert kind="error">{error}</Alert>}
      {!destination && lines.length > 0 && (
        <Alert kind="warning">{taxDocumentMessage("SALES_TAX_DESTINATION_REQUIRED", L)}</Alert>
      )}
      {!busy && !error && missing.length > 0 && (
        <Alert kind="warning">
          {taxDocumentMessage(value?.treatment === "intra_community"
            ? "SALES_TAX_EXEMPT_VAT_ID_REQUIRED"
            : "SALES_TAX_RATE_MISSING", L)}
          {" "}{L("Positionen", "Lines")} {missing.join(", ")}.
        </Alert>
      )}
    </fieldset>
  );
}
