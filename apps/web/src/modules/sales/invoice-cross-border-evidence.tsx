"use client";

import { taxDocumentMessage } from "./document-tax-fields";
import { useId, useState } from "react";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { CrossBorderInvoiceStatus } from "../../../../../packages/schemas/src/sales-cross-border-evidence";

type Localize = (de: string, en: string) => string;
type Delivery = CrossBorderInvoiceStatus["deliveries"][number];
type RunEvidenceAction = (action: () => Promise<void>) => void;

function pdfBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener(
      "load",
      () => {
        const encoded = String(reader.result).split(",")[1];
        if (encoded) resolve(encoded);
        else reject();
      },
      { once: true },
    );
    reader.addEventListener("error", reject, { once: true });
    reader.readAsDataURL(file);
  });
}

function DeliveryEvidence({
  base,
  delivery,
  status,
  L,
  disabled,
  issuer,
  run,
  refresh,
}: {
  base: string;
  delivery: Delivery;
  status: CrossBorderInvoiceStatus;
  L: Localize;
  disabled: boolean;
  issuer: () => string;
  run: RunEvidenceAction;
  refresh: () => Promise<void>;
}) {
  const field = useId();
  const [kind, setKind] = useState<"transport" | "vat_official">("transport");
  const [reference, setReference] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [fileReset, setFileReset] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const path = base + "/deliveries/" + delivery.id;
  const intraCommunity = status.treatment === "intra_community";
  const evidenceLink = (id: string) =>
    "/api" + base + "/cross-border-evidence/" + id + "/file";
  const vatLabel = {
    not_required: "",
    missing: L("USt-IdNr.-Nachweis offen", "VAT ID evidence pending"),
    valid: L("USt-IdNr. bestätigt", "VAT ID confirmed"),
    invalid: L("USt-IdNr. ungültig", "VAT ID invalid"),
    unavailable: L(
      "Onlineprüfung vorübergehend nicht verfügbar",
      "Online validation temporarily unavailable",
    ),
  }[delivery.vatStatus];

  function message(cause: unknown) {
    if (cause instanceof ApiError) {
      const taxError = taxDocumentMessage(cause.code, L);
      if (taxError) return taxError;
      switch (cause.code) {
        case "FILES_NOT_CONFIGURED":
          return L(
            "Die private Dateiablage ist noch nicht eingerichtet.",
            "Private file storage is not configured.",
          );
        case "SALES_CROSS_BORDER_ISSUER_INVALID":
          return L(
            "Für den gewählten Aussteller fehlt eine USt-IdNr. aus dem Versandland.",
            "The selected issuer needs a VAT ID from the dispatch country.",
          );
        case "SALES_CROSS_BORDER_EVIDENCE_REQUIRED":
          return L(
            "Prüfe zuerst die hinterlegte USt-IdNr. des Kunden.",
            "Check the customer's VAT ID in the partner record first.",
          );
      }
    }
    return L(
      "Der Nachweis konnte nicht verarbeitet werden.",
      "The evidence could not be processed.",
    );
  }

  function check() {
    const issuerReleaseId = issuer();
    if (!issuerReleaseId) {
      setError(L("Wähle zuerst den Aussteller.", "Select the issuer first."));
      return;
    }
    run(async () => {
      setError("");
      setNotice("");
      try {
        const result = await post<{
          status: "valid" | "invalid" | "unavailable";
        }>(path + "/vies-check", { issuerReleaseId });
        setNotice(
          result.status === "valid"
            ? L(
                "Die amtliche Abfrage war positiv und gilt für den Abfragetag. Für einen abweichenden Liefertag ist ein datierter Amtsnachweis nötig.",
                "The official check was positive on the check date. For a different delivery date, provide dated official evidence.",
              )
            : result.status === "invalid"
              ? L(
                  "Die amtliche Abfrage hat die Nummer als ungültig gemeldet.",
                  "The official check returned an invalid number.",
                )
              : L(
                  "Die amtliche Abfrage war nicht verfügbar.",
                  "The official check was unavailable.",
                ),
        );
        await refresh();
      } catch (cause) {
        setError(message(cause));
      }
    });
  }

  function upload() {
    if (!file || !confirmed || !reference.trim() || disabled) return;
    if (file.size > 4_000_000) {
      setError(
        L(
          "Die PDF-Datei darf höchstens 4 MB groß sein.",
          "The PDF may be up to 4 MB.",
        ),
      );
      return;
    }
    run(async () => {
      setError("");
      setNotice("");
      try {
        await post(path + "/cross-border-evidence", {
          kind,
          confirmed: true,
          filename: file.name,
          pdfBase64: await pdfBase64(file),
          reference: reference.trim(),
        });
        setFile(null);
        setFileReset((current) => current + 1);
        setReference("");
        setConfirmed(false);
        setNotice(L("Nachweis gespeichert.", "Evidence saved."));
        await refresh();
      } catch (cause) {
        setError(message(cause));
      }
    });
  }

  return (
    <fieldset className="work-stack min-w-0">
      <legend>{delivery.reference}</legend>
      <p className="text-ods-label">
        {delivery.transportConfirmed
          ? L("Liefernachweis bestätigt", "Delivery evidence confirmed")
          : L("Liefernachweis offen", "Delivery evidence pending")}
        {vatLabel ? " · " + vatLabel : ""}
      </p>
      <p className="text-ods-label">
        {L("Liefertag", "Delivery date")}{" "}
        <time dateTime={delivery.deliveredOn}>{delivery.deliveredOn}</time>
        {delivery.invoiceBy && (
          <>
            {" "}
            · {L("Rechnungsfrist", "Invoice deadline")}{" "}
            <time dateTime={delivery.invoiceBy}>{delivery.invoiceBy}</time>
          </>
        )}
      </p>
      {delivery.transportEvidenceId && status.mayRecordEvidence && (
        <a href={evidenceLink(delivery.transportEvidenceId)}>
          {L("Liefernachweis herunterladen", "Download delivery evidence")}
        </a>
      )}
      {delivery.vatEvidenceId && status.mayRecordEvidence && (
        <a href={evidenceLink(delivery.vatEvidenceId)}>
          {L(
            "Amtlichen Nachweis herunterladen",
            "Download official VAT evidence",
          )}
        </a>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {notice && <p role="status">{notice}</p>}
      {status.mayRecordEvidence && (
        <>
          {intraCommunity && status.onlineVatCheck && (
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={check}
            >
              {L("USt-IdNr. amtlich prüfen", "Check VAT ID with VIES")}
            </Button>
          )}
          <label htmlFor={field + "-kind"}>
            {L("Art des Nachweises", "Evidence type")}
          </label>
          <select
            id={field + "-kind"}
            className="input"
            disabled={disabled}
            value={kind}
            onChange={(event) => {
              setKind(
                event.target.value === "vat_official"
                  ? "vat_official"
                  : "transport",
              );
              setConfirmed(false);
            }}
          >
            <option value="transport">
              {intraCommunity
                ? L("Transportnachweis", "Transport evidence")
                : L("Ausfuhrnachweis", "Export evidence")}
            </option>
            {intraCommunity && (
              <option value="vat_official">
                {L("Amtlicher USt-IdNr.-Nachweis", "Official VAT ID evidence")}
              </option>
            )}
          </select>
          <label htmlFor={field + "-reference"}>
            {L("Nachweisreferenz", "Evidence reference")}
          </label>
          <Input
            id={field + "-reference"}
            value={reference}
            maxLength={120}
            disabled={disabled}
            onChange={(event) => {
              setReference(event.target.value);
              setConfirmed(false);
            }}
          />
          <label htmlFor={field + "-pdf"}>
            {L("Nachweis als PDF", "Evidence as PDF")}
          </label>
          <Input
            key={fileReset}
            id={field + "-pdf"}
            type="file"
            accept="application/pdf,.pdf"
            disabled={disabled}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setConfirmed(false);
            }}
          />
          <label className="flex items-start gap-ods-8">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={disabled}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            {kind === "vat_official"
              ? L(
                  "Ich bestätige die Gültigkeit der USt-IdNr. am Liefertag laut amtlichem Nachweis.",
                  "I confirm the official evidence covers the VAT ID on the delivery date.",
                )
              : L(
                  "Ich habe den Nachweis für diese Warenmenge, den Versandursprung und das zutreffende Umsatzsteuergebiet des Lieferziels geprüft.",
                  "I have reviewed the evidence for these quantities, the dispatch origin and the VAT territory of the delivery destination.",
                )}
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !confirmed || !file || !reference.trim()}
            onClick={upload}
          >
            {L("Nachweis speichern", "Save evidence")}
          </Button>
        </>
      )}
    </fieldset>
  );
}

export function InvoiceCrossBorderEvidence({
  base,
  status,
  L,
  disabled,
  issuer,
  run,
  refresh,
}: {
  base: string;
  status: CrossBorderInvoiceStatus;
  L: Localize;
  disabled: boolean;
  issuer: () => string;
  run: RunEvidenceAction;
  refresh: () => Promise<void>;
}) {
  return (
    <section
      className="work-stack"
      aria-label={L("Nachweise zur Steuerbefreiung", "VAT exemption evidence")}
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">
        {status.treatment === "intra_community"
          ? L("Innergemeinschaftliche Lieferung", "Intra-Community supply")
          : L("Ausfuhrlieferung", "Export")}
      </h3>
      {status.deliveries.map((delivery) => (
        <DeliveryEvidence
          key={delivery.id}
          {...{ base, status, L, disabled, issuer, run, refresh, delivery }}
        />
      ))}
      <Button
        type="button"
        variant="ghost"
        disabled={disabled}
        onClick={() => run(refresh)}
      >
        {L("Nachweisstatus aktualisieren", "Refresh evidence status")}
      </Button>
    </section>
  );
}
