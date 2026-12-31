"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { taxDocumentMessage } from "./document-tax-fields";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  salesInvoiceIssueBookInput,
  salesInvoiceIssueInput,
  salesInvoiceIssueOptions,
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
  type SalesInvoiceIssueBookInput,
  type SalesInvoiceIssueInput,
  type SalesInvoiceIssueOptions,
  type SalesInvoiceIssuePreview,
  type SalesInvoiceIssueReceipt,
} from "../../../../../packages/schemas/src/sales-invoice-issue";
import { FollowupMetrics, FollowupReview } from "./followup-review";
import reviewStyles from "./followup-review.module.css";
import { InvoiceAdvanceApplication } from "./invoice-advance-application";
import { InvoiceCrossBorderEvidence } from "./invoice-cross-border-evidence";
import { displaySalesQuantity } from "./sales-position-values";

type Localize = (de: string, en: string) => string;

const xrechnungFields = [
  {
    name: "buyerReference",
    label: ["Käuferreferenz", "Buyer reference"],
    type: "text",
  },
  {
    name: "issuerEmail",
    label: [
      "Elektronische Adresse des Ausstellers",
      "Issuer electronic address",
    ],
    type: "email",
  },
  {
    name: "buyerEmail",
    label: ["Elektronische Adresse des Käufers", "Buyer electronic address"],
    type: "email",
  },
  {
    name: "issuerContactName",
    label: ["Kontaktname des Ausstellers", "Issuer contact name"],
    type: "text",
  },
  {
    name: "issuerContactPhone",
    label: ["Telefon des Ausstellers", "Issuer phone"],
    type: "tel",
  },
  { name: "paymentIban", label: ["Test-IBAN", "Test IBAN"], type: "text" },
] as const;

export function readInvoiceIssueAttempt(key: string) {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const attempt = salesInvoiceIssueBookInput.safeParse(JSON.parse(raw));
      if (attempt.success) return attempt.data;
    }
  } catch {
    // The verified server receipt remains authoritative without session storage.
  }
  return null;
}

export function storeInvoiceIssueAttempt(
  key: string,
  attempt: SalesInvoiceIssueBookInput | null,
) {
  try {
    if (attempt) sessionStorage.setItem(key, JSON.stringify(attempt));
    else sessionStorage.removeItem(key);
  } catch {
    // The open workspace still retains the attempted request in memory.
  }
}

const reloadCodes = new Set([
  "SALES_INVOICE_DRAFT_ALREADY_ISSUED",
  "SALES_INVOICE_DRAFT_CONFLICT",
  "SALES_INVOICE_DRAFT_DISCARDED",
  "RETRY_CONFLICT",
]);
const messages: Record<string, [string, string]> = {
  SALES_ADVANCE_INVOICE_UNAVAILABLE: [
    "Die Anzahlungsverrechnung ist momentan nicht verfügbar. Prüfe den Finanzstatus und erstelle eine neue Vorschau.",
    "Advance application is unavailable. Check the Finance status and generate a new preview.",
  ],
  SALES_ADVANCE_INVOICE_SOURCE_UNAVAILABLE: [
    "Die Auftragsrevision oder die zugeordneten Anzahlungen sind nicht mehr abrechenbar. Prüfe die Quellen des Entwurfs.",
    "The order revision or its assigned advances can no longer be billed. Review the draft sources.",
  ],
  SALES_ADVANCE_INVOICE_ISSUER_UNAVAILABLE: [
    "Die Verrechnung im F06-Testprofil erfordert einen freigegebenen deutschen Aussteller.",
    "Advance application in the F06 test profile requires an approved German issuer.",
  ],
  SALES_ADVANCE_INVOICE_PAYMENT_TERM_UNAVAILABLE: [
    "Das F06-Testprofil unterstützt bei Anzahlungsverrechnung keine Raten oder Skonti.",
    "The F06 test profile does not support installments or early-payment discounts with applied advances.",
  ],
  SALES_ADVANCE_INVOICE_CATEGORY_REQUIRED: [
    "Für die Verrechnung müssen alle Rechnungspositionen einer Erlöskategorie zugeordnet sein. Prüfe die Positionen des Auftrags.",
    "Advance application requires an income category on each invoice line. Review the order positions.",
  ],
  SALES_XRECHNUNG_SOURCE_INELIGIBLE: [
    "Dieser Beleg erfüllt das freigegebene synthetische XRechnungsprofil nicht. Prüfe Aussteller, Rechnungsadresse, Steuer und Lieferquelle.",
    "This document does not meet the approved synthetic XRechnung profile. Check the issuer, billing address, tax and delivery source.",
  ],
  SALES_XRECHNUNG_PILOT_UNAVAILABLE: [
    "Der synthetische XRechnungspilot ist für dieses Projekt nicht verfügbar.",
    "The synthetic XRechnung pilot is unavailable for this project.",
  ],
  SALES_MILESTONE_BILLING_SOURCE_CHANGED: [
    "Die Meilensteinabnahme wurde geändert oder widerrufen. Prüfe die freigegebene Quelle in Orbit Work.",
    "The milestone acceptance changed or was revoked. Review the approved source in Orbit Work.",
  ],
  SALES_MILESTONE_BILLING_AMOUNT_MISMATCH: [
    "Der Rechnungsbetrag weicht von der freigegebenen Meilensteinabnahme ab.",
    "The invoice amount differs from the approved milestone acceptance.",
  ],
  SALES_MILESTONE_BILLING_ORDER_INELIGIBLE: [
    "Der Auftrag ist für die Meilensteinabrechnung nicht verfügbar.",
    "The order is no longer eligible for milestone billing.",
  ],
  SALES_INVOICE_ISSUE_APPROVAL_CONFLICT: [
    "Die geprüften Ausgabedaten haben sich geändert. Erstelle eine neue Vorschau.",
    "The reviewed issuance details have changed. Generate a new preview.",
  ],
  SALES_INVOICE_ISSUE_SOURCE_CHANGED: [
    "Die Lieferquelle oder die abrechenbare Menge hat sich geändert. Prüfe den Entwurf erneut.",
    "The delivery source or billable quantity has changed. Review the draft.",
  ],
  SALES_INVOICE_ISSUE_ISSUER_UNAVAILABLE: [
    "Der ausgewählte Aussteller ist nicht mehr verfügbar. Wähle einen freigegebenen Aussteller.",
    "The selected issuer is unavailable. Select an approved issuer.",
  ],
  SALES_INVOICE_ISSUE_DATE_BEFORE_DELIVERY: [
    "Das Rechnungsdatum liegt vor dem Liefertag.",
    "The issue date is before the delivery date.",
  ],
  SALES_INVOICE_ISSUE_DATE_BEFORE_SERVICE: [
    "Das Rechnungsdatum liegt vor dem Tag der Leistungserbringung.",
    "The issue date is before the service was performed.",
  ],
  SALES_INVOICE_ISSUE_DATE_BEFORE_SALE: [
    "Das Rechnungsdatum liegt vor dem Verkaufsdatum.",
    "The issue date is before the sale date.",
  ],
  INVOICE_PDF_CHARACTER_UNSUPPORTED: [
    "Ein Zeichen im Rechnungsinhalt kann nicht im PDF dargestellt werden. Prüfe den Aussteller und die Belegdaten.",
    "The invoice contains a character the PDF cannot display. Review the issuer and invoice details.",
  ],
};
const termsCodes = new Set([
  "DUE_DATE_REQUIRED",
  "DUE_DATE_INVALID",
  "PAYMENT_INSTALLMENT_DEADLINE_MISMATCH",
  "PAYMENT_DISCOUNT_AFTER_DUE",
]);

function describeError(error: unknown, L: Localize, service: boolean) {
  if (error instanceof ApiError) {
    if (error.code === "SALES_INVOICE_TAX_RATE_UNVERIFIED")
      return L("Die Steuerentscheidung für eine Artikelposition fehlt. Prüfe den Auftrag.", "A line is missing its tax determination. Review the order.");
    const taxError = taxDocumentMessage(error.code, L);
    if (taxError) return taxError;
    if (error.code === "SALES_INVOICE_TAX_RATE_CHANGED")
      return L(
        "Der Steuersatz am Leistungsdatum weicht vom Auftrag ab. Kläre den Steuerfall vor der Ausgabe.",
        "The tax rate on the supply date differs from the order. Review the tax before issuing the invoice.",
      );
    if (error.code === "SALES_CROSS_BORDER_EVIDENCE_REQUIRED")
      return L(
        "Für die steuerfreie Schlussrechnung fehlen bestätigte Nachweise.",
        "The VAT-exempt final invoice needs confirmed evidence.",
      );
    if (error.code === "SALES_CROSS_BORDER_DESTINATION_UNVERIFIED")
      return L(
        "Das maßgebliche Umsatzsteuergebiet der Lieferung muss geprüft werden.",
        "Review the VAT territory for this delivery.",
      );
    if (error.code === "SALES_CROSS_BORDER_ISSUER_INVALID")
      return L(
        "Der gewählte Aussteller erfüllt die Anforderungen für diesen Steuerfall nicht.",
        "The selected issuer does not meet the requirements for this tax treatment.",
      );
    if (error.code === "SALES_ADVANCE_INVOICE_FINANCE_REQUIRED")
      return L(
        "Für die Ausgabe mit Anzahlungsverrechnung ist das Finance-Buchungsrecht erforderlich.",
        "Issuing an invoice with applied advances requires Finance posting permission.",
      );
    if ([401, 403, 404].includes(error.status))
      return L(
        "Die Rechnungsausgabe ist für dich nicht verfügbar.",
        "Invoice issuance is unavailable to you.",
      );
    if (reloadCodes.has(error.code))
      return L(
        "Der Entwurf hat inzwischen einen neuen Stand. Lade die aktuelle Fassung.",
        "This draft has changed. Load the latest version.",
      );
    if (termsCodes.has(error.code))
      return L(
        "Prüfe das Fälligkeitsdatum und die vereinbarten Zahlungsbedingungen.",
        "Check the due date and the agreed payment terms.",
      );
    if (service && error.code === "SALES_INVOICE_ISSUE_SOURCE_CHANGED")
      return L(
        "Der Leistungsnachweis oder die abrechenbare Menge hat sich geändert. Prüfe den Entwurf erneut.",
        "The service proof or billable quantity has changed. Review the draft.",
      );
    const message = messages[error.code];
    if (message) return L(...message);
  }
  return L(
    "Die Rechnungsausgabe ist fehlgeschlagen. Prüfe deine Eingaben und versuche es erneut.",
    "Could not issue the invoice. Review your entries and try again.",
  );
}

export function InvoiceIssueDialog({
  path,
  draftId,
  serviceProofId,
  immediateSaleId,
  version,
  attempt,
  onAttempt,
  onBusy,
  onClose,
  onReload,
  onIssued,
}: {
  path: string;
  draftId: string;
  serviceProofId?: string;
  immediateSaleId?: string;
  version: number;
  attempt: SalesInvoiceIssueBookInput | null;
  onAttempt: (attempt: SalesInvoiceIssueBookInput | null) => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onReload: () => void;
  onIssued: (receipt: SalesInvoiceIssueReceipt) => void;
}) {
  const { locale, project } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const optionsPath = path + "/issue-options";
  const optionsResource = useResource<SalesInvoiceIssueOptions>(
    attempt ? null : optionsPath,
  );
  const options =
    optionsResource.path === optionsPath ? optionsResource.data : null;
  const [updatedEvidence, setUpdatedEvidence] = useState<{
    options: SalesInvoiceIssueOptions;
    crossBorder: NonNullable<SalesInvoiceIssueOptions["crossBorder"]>;
  }>();
  const crossBorder =
    updatedEvidence && updatedEvidence.options === options
      ? updatedEvidence.crossBorder
      : options?.crossBorder;
  const [input, setInput] = useState<SalesInvoiceIssueInput>();
  const [useXRechnung, setUseXRechnung] = useState(false);
  const [review, setReview] = useState<SalesInvoiceIssuePreview>();
  const [error, setError] = useState("");
  const [reloadRequired, setReloadRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const issuerSelect = useRef<HTMLSelectElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const dateHint = useId();
  const optionsError =
    optionsResource.errorPath === optionsPath ? optionsResource.error : null;
  const staleReview = Boolean(review && review.draftVersion !== version);
  const reviewNeedsReload =
    reloadRequired ||
    staleReview ||
    Boolean(optionsError && reloadCodes.has(optionsError.code));

  useEffect(() => {
    if (error) errorSummary.current?.focus();
  }, [error]);

  function failure(cause: unknown) {
    setError(describeError(cause, L, Boolean(serviceProofId)));
    if (cause instanceof ApiError) {
      if (
        reloadCodes.has(cause.code) ||
        cause.code === "SALES_INVOICE_ISSUE_SOURCE_CHANGED"
      )
        setReloadRequired(true);
      if (cause.code === "SALES_INVOICE_ISSUE_ISSUER_UNAVAILABLE")
        optionsResource.refresh();
    }
  }

  async function run(task: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await task();
    } finally {
      operation.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  async function refreshEvidence() {
    if (!options) return;
    try {
      const current = salesInvoiceIssueOptions.parse(
        await api<unknown>(optionsPath),
      );
      if (!current.crossBorder) {
        setReloadRequired(true);
        return;
      }
      setUpdatedEvidence({ options, crossBorder: current.crossBorder });
    } catch (cause) {
      if (cause instanceof ApiError && reloadCodes.has(cause.code)) {
        failure(cause);
        return;
      }
      setError(
        L(
          "Der Nachweisstatus konnte nicht aktualisiert werden. Versuche es erneut.",
          "The evidence status could not be refreshed. Try again.",
        ),
      );
    }
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt || reviewNeedsReload) return;
    if (
      crossBorder?.deliveries.some(
        (delivery) =>
          !delivery.transportConfirmed ||
          !["valid", "not_required"].includes(delivery.vatStatus),
      )
    ) {
      setError(
        L(
          "Für die steuerfreie Schlussrechnung fehlen bestätigte Nachweise.",
          "The VAT-exempt final invoice needs confirmed evidence.",
        ),
      );
      return;
    }
    const form = new FormData(event.currentTarget);
    const parsed = salesInvoiceIssueInput.safeParse({
      issuerReleaseId: form.get("issuerReleaseId"),
      issueDate: form.get("issueDate"),
      dueDate: form.get("dueDate") || undefined,
      expectedVersion: version,
      ...(options?.xrechnungPilot &&
        useXRechnung && {
          xrechnung: Object.fromEntries(
            xrechnungFields.map(({ name }) => [name, form.get(name)]),
          ),
        }),
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues.some(({ path }) => path[0] === "xrechnung")
          ? L(
              "Prüfe die XRechnungsdaten. Beide elektronischen Adressen benötigen die Testdomain .invalid.",
              "Check the XRechnung details. Both electronic addresses require the .invalid test domain.",
            )
          : L(
              "Wähle einen freigegebenen Aussteller und prüfe die Datumsangaben.",
              "Select an approved issuer and check the dates.",
            ),
      );
      return;
    }
    const selection = parsed.data;
    setInput(selection);
    void run(async () => {
      try {
        const approval = salesInvoiceIssuePreview.parse(
          await post<unknown>(path + "/issue-preview", selection),
        );
        if (
          approval.draftId !== draftId ||
          approval.serviceProof?.id !== serviceProofId ||
          approval.immediateSale?.id !== immediateSaleId ||
          approval.draftVersion !== selection.expectedVersion ||
          approval.issuer.id !== selection.issuerReleaseId ||
          approval.issueDate !== selection.issueDate ||
          (selection.dueDate && approval.dueDate !== selection.dueDate) ||
          xrechnungFields.some(
            ({ name }) =>
              approval.xrechnung?.[name] !== selection.xrechnung?.[name],
          )
        ) {
          setReloadRequired(true);
          setError(
            L(
              "Die Vorschau stimmt nicht mit dem ausgewählten Entwurf überein.",
              "The preview does not match the selected draft.",
            ),
          );
          return;
        }
        setReview(approval);
        requestAnimationFrame(() => reviewHeading.current?.focus());
      } catch (cause) {
        failure(cause);
      }
    });
  }

  function issue() {
    if (operation.current || reviewNeedsReload) return;
    const request =
      attempt ??
      (input &&
        review?.draftVersion === version && {
          ...input,
          requestId: crypto.randomUUID(),
          approvalHash: review.approvalHash,
          confirmed: true as const,
        });
    if (!request) return;
    void run(async () => {
      onAttempt(request);
      let receipt: SalesInvoiceIssueReceipt;
      try {
        receipt = salesInvoiceIssueReceipt.parse(
          await post<unknown>(path + "/issue", request),
        );
        if (receipt.draftId !== draftId)
          throw new Error("Invoice receipt mismatch");
      } catch (cause) {
        if (
          cause instanceof ApiError &&
          [400, 401, 403, 404, 409, 422].includes(cause.status) &&
          (!attempt || cause.status === 409 || cause.status === 422)
        ) {
          onAttempt(null);
          setReview(undefined);
          failure(cause);
        } else {
          setError(
            L(
              "Die Ausgabe konnte nicht bestätigt werden. Wiederhole dieselbe Anfrage, um das Ergebnis zu prüfen.",
              "The issuance result could not be confirmed. Retry the same request to check the result.",
            ),
          );
        }
        return;
      }
      onAttempt(null);
      onIssued(receipt);
    });
  }

  function close() {
    if (!operation.current) onClose();
  }

  const cancel = (
    <Button type="button" variant="outline" disabled={busy} onClick={close}>
      {attempt ? L("Schließen", "Close") : L("Abbrechen", "Cancel")}
    </Button>
  );

  return (
    <Modal
      title={L("Rechnung ausstellen", "Issue invoice")}
      onClose={close}
      wide
    >
      <div className="work-stack min-w-0" aria-busy={busy || undefined}>
        {error && (
          <div ref={errorSummary} tabIndex={-1}>
            <Alert kind="error">{error}</Alert>
          </div>
        )}
        {reviewNeedsReload ? (
          <>
            {!error && (
              <Alert kind="error">
                {optionsError
                  ? describeError(optionsError, L, Boolean(serviceProofId))
                  : L(
                      "Der Entwurf hat inzwischen einen neuen Stand. Lade die aktuelle Fassung.",
                      "This draft has changed. Load the latest version.",
                    )}
              </Alert>
            )}
            <FormActions>
              {cancel}
              <Button type="button" onClick={onReload}>
                {L("Aktuelle Fassung laden", "Load latest version")}
              </Button>
            </FormActions>
          </>
        ) : attempt ? (
          <>
            <p role="status">
              {busy
                ? L("Ausgabe wird geprüft …", "Checking issuance…")
                : L(
                    "Für diesen Entwurf wurde bereits eine Ausgabe angefragt.",
                    "An issuance request for this draft is awaiting confirmation.",
                  )}
            </p>
            <FormActions>
              {cancel}
              <Button type="button" disabled={busy} onClick={issue}>
                {L("Ausgabe erneut prüfen", "Retry issuance")}
              </Button>
            </FormActions>
          </>
        ) : review ? (
          <>
            <h3 ref={reviewHeading} tabIndex={-1} className="[font-weight:var(--ods-weight-semibold)]">
              {L("Rechnungsdaten prüfen", "Review invoice details")}
            </h3>
            <InvoiceIssueReview review={review} locale={locale} L={L} />
            <p>
              {L(
                "Mit deiner Bestätigung erhält die Rechnung eine feste Nummer und ein unveränderliches PDF.",
                "Confirming assigns an invoice number and creates an immutable PDF.",
              )}
            </p>
            <FormActions>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setReview(undefined);
                }}
              >
                {L("Ausgabedaten ändern", "Edit issuance details")}
              </Button>
              {cancel}
              <Button
                type="button"
                disabled={busy || review.draftVersion !== version}
                onClick={issue}
              >
                {L("Ausgabe bestätigen", "Confirm issue")}
              </Button>
            </FormActions>
          </>
        ) : optionsError ? (
          <Alert kind="error">
            <p>{describeError(optionsError, L, Boolean(serviceProofId))}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={optionsResource.refresh}
            >
              {L("Erneut versuchen", "Try again")}
            </Button>
          </Alert>
        ) : !options || optionsResource.loading ? (
          <Loading
            label={L("Aussteller werden geladen …", "Loading issuers…")}
          />
        ) : options.issuers.length === 0 ? (
          <Alert kind="warning">
            {L(
              "Für dieses Projekt ist kein freigegebener Aussteller verfügbar.",
              "This project has no approved issuer.",
            )}
          </Alert>
        ) : (
          <form onSubmit={preview} className="work-stack">
            <label>
              {L("Freigegebener Aussteller", "Approved issuer")}
              <Select
                density="compact"
                name="issuerReleaseId"
                ref={issuerSelect}
                defaultValue={
                  options.issuers.some(
                    ({ id }) => id === input?.issuerReleaseId,
                  )
                    ? input?.issuerReleaseId
                    : options.issuers.length === 1
                      ? options.issuers[0].id
                      : ""
                }
                disabled={busy}
                required
              >
                <option value="">
                  {L("Aussteller wählen", "Select issuer")}
                </option>
                {options.issuers.map(({ id, name, releasedAt }) => (
                  <option key={id} value={id}>
                    {name} ·{" "}
                    {new Intl.DateTimeFormat(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: project.timezone,
                    }).format(new Date(releasedAt))}
                  </option>
                ))}
              </Select>
            </label>
            <div className="grid gap-ods-12 orbit-shipment-parcel-wide:grid-cols-2">
              <label>
                {L("Rechnungsdatum", "Issue date")}
                <Input
                  name="issueDate"
                  type="date"
                  defaultValue={input?.issueDate ?? options.issueDate}
                  disabled={busy}
                  required
                />
              </label>
              <label>
                {options.dueDate
                  ? L("Fälligkeitsdatum (optional)", "Due date (optional)")
                  : L("Fälligkeitsdatum", "Due date")}
                <Input
                  name="dueDate"
                  type="date"
                  defaultValue={input?.dueDate}
                  disabled={busy}
                  required={!options.dueDate}
                  aria-describedby={options.dueDate ? dateHint : undefined}
                />
              </label>
            </div>
            {options.dueDate && (
              <p id={dateHint} className="muted text-ods-label">
                {L(
                  "Ohne Eingabe gilt die Fälligkeit aus den vereinbarten Zahlungsbedingungen.",
                  "If left blank, the agreed payment terms determine the due date.",
                )}
              </p>
            )}
            {crossBorder && (
              <InvoiceCrossBorderEvidence
                base={path.split("/invoice-drafts/")[0]!}
                status={crossBorder}
                L={L}
                disabled={busy}
                issuer={() => issuerSelect.current?.value ?? ""}
                run={run}
                refresh={refreshEvidence}
              />
            )}
            {options.xrechnungPilot && (
              <>
                <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
                  <input
                    type="checkbox"
                    checked={useXRechnung}
                    onChange={(event) => setUseXRechnung(event.target.checked)}
                    disabled={busy}
                  />
                  {L(
                    "Synthetische XRechnung vorbereiten",
                    "Prepare synthetic XRechnung",
                  )}
                </label>
                {useXRechnung && (
                  <fieldset
                    className="work-stack min-w-0"
                    data-testid="sales-xrechnung-inputs"
                  >
                    <legend className="[font-weight:var(--ods-weight-semibold)]">
                      XRechnung UBL 3.0.2
                    </legend>
                    <p className="muted text-ods-label">
                      {L(
                        "Verwende fiktive Testdaten und elektronische Adressen unter .invalid.",
                        "Use fictional test data and electronic addresses under .invalid.",
                      )}
                    </p>
                    {xrechnungFields.map(({ name, label, type }) => (
                      <label key={name}>
                        {L(label[0], label[1])}
                        <Input
                          type={type}
                          name={name}
                          defaultValue={input?.xrechnung?.[name]}
                          disabled={busy}
                          autoComplete="off"
                          required
                        />
                      </label>
                    ))}
                  </fieldset>
                )}
              </>
            )}
            <FormActions>
              {cancel}
              <Button type="submit" disabled={busy}>
                {L("Ausgabevorschau prüfen", "Preview issuance")}
              </Button>
            </FormActions>
          </form>
        )}
      </div>
    </Modal>
  );
}

function InvoiceIssueReview({
  review,
  locale,
  L,
}: {
  review: SalesInvoiceIssuePreview;
  locale: Locale;
  L: Localize;
}) {
  const amount = (value: string) =>
    [locale === "de" ? value.replace(".", ",") : value, review.currency].join(
      " ",
    );
  const taxRate = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  const labels = [
    L("Quellposition", "Source position"),
    L("Menge", "Quantity"),
    L("Einzelpreis netto", "Net unit price"),
    L("Steuersatz", "Tax rate"),
    L("Netto", "Net"),
    L("Steuer", "Tax"),
  ];
  const source = review.immediateSale
    ? {
        label: L("Direktverkauf", "Direct sale"),
        value: review.immediateSale.orderReference,
      }
    : review.serviceProof
      ? {
          label: L("Leistungsnachweis", "Service proof"),
          value: review.serviceProof.reference,
        }
      : review.deliverySources
        ? {
            label: L("Quelllieferungen", "Source deliveries"),
            value: review.deliverySources.length,
          }
        : {
            label: L("Quelllieferung", "Source delivery"),
            value: review.deliveryReference,
          };
  const summary = (
    <>
      <div data-testid="sales-invoice-issue-preview">
        <FollowupMetrics
          items={[
            {
              label: L("Freigegebener Aussteller", "Approved issuer"),
              value: review.issuer.name,
            },
            {
              label: L("Kunde", "Customer"),
              value: review.customerName ?? "—",
            },
            source,
            {
              label: L("Rechnungsdatum", "Issue date"),
              value: (
                <time dateTime={review.issueDate}>{review.issueDate}</time>
              ),
            },
            {
              label: L("Fälligkeitsdatum", "Due date"),
              value: <time dateTime={review.dueDate}>{review.dueDate}</time>,
            },
          ]}
        />
      </div>
      {review.xrechnung && (
        <section
          className="work-stack min-w-0"
          data-testid="sales-xrechnung-issue-preview"
        >
          <h4 className="[font-weight:var(--ods-weight-semibold)]">
            {L(
              "XRechnung UBL 3.0.2 · Testdaten",
              "XRechnung UBL 3.0.2 · Test data",
            )}
          </h4>
          <dl className="record-detail min-w-0">
            {xrechnungFields.map(({ name, label }) => (
              <div key={name}>
                <dt>{L(label[0], label[1])}</dt>
                <dd className="[overflow-wrap:anywhere]">
                  {review.xrechnung?.[name]}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {review.advanceApplication ? (
        <InvoiceAdvanceApplication
          application={review.advanceApplication}
          locale={locale}
          preview
        />
      ) : (
        <FollowupMetrics
          items={[
            { label: L("Netto", "Net"), value: amount(review.totals.net) },
            { label: L("Steuer", "Tax"), value: amount(review.totals.tax) },
            { label: L("Brutto", "Gross"), value: amount(review.totals.gross) },
          ]}
        />
      )}
    </>
  );

  return (
    <FollowupReview
      summary={summary}
      detailsLabel={L(
        `Rechnungspositionen prüfen (${review.lines.length})`,
        `Review invoice positions (${review.lines.length})`,
      )}
      details={
        <>
          {review.deliverySources && (
            <ul aria-label={L("Quelllieferungen", "Source deliveries")}>
              {review.deliverySources.map(
                ({ deliveryId, deliveryReference, deliveredOn }) => (
                  <li key={deliveryId}>
                    {deliveryReference} ·{" "}
                    <time dateTime={deliveredOn}>{deliveredOn}</time>
                  </li>
                ),
              )}
            </ul>
          )}
          {review.immediateSale && (
            <FollowupMetrics
              items={[
                {
                  label: L("Verkaufsdatum", "Sold on"),
                  value: (
                    <time dateTime={review.immediateSale.soldOn}>
                      {review.immediateSale.soldOn}
                    </time>
                  ),
                },
              ]}
            />
          )}
          {review.serviceProof && (
            <FollowupMetrics
              items={[
                {
                  label: L("Leistungstag", "Performed on"),
                  value: (
                    <time dateTime={review.serviceProof.performedOn}>
                      {review.serviceProof.performedOn}
                    </time>
                  ),
                },
              ]}
            />
          )}
          <div
            className="table-wrap max-w-full"
            role="region"
            tabIndex={0}
            aria-label={L("Rechnungspositionen", "Invoice positions")}
          >
            <table
              className={`table-plain-head ${reviewStyles.positions}`}
              role="table"
            >
              <thead role="rowgroup">
                <tr role="row">
                  {labels.map((label) => (
                    <th key={label} scope="col" role="columnheader">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {review.lines.map((line) => (
                  <tr
                    role="row"
                    key={[line.deliveryId, line.lineId].join(":")}
                    data-invoice-source-line={line.lineId}
                    data-invoice-source-delivery={line.deliveryId}
                    data-service-proof-id={
                      line.serviceProofId ?? review.serviceProof?.id
                    }
                  >
                    <th scope="row" role="rowheader">
                      <div className="[overflow-wrap:anywhere]">
                        {line.description}
                      </div>
                      <small className="muted block [overflow-wrap:anywhere]">
                        {line.deliveryReference &&
                          line.deliveryReference + " · "}
                        {line.serviceProofReference &&
                          line.serviceProofReference + " · "}
                        {line.orderReference}
                        {line.orderRevision !== null
                          ? " · r" + line.orderRevision
                          : ""}
                      </small>
                    </th>
                    {[
                      `${displaySalesQuantity(line.quantity, locale)} ${line.unitCode}`,
                      amount(line.unitNet),
                      taxRate.format(line.taxBasisPoints / 10_000),
                      amount(line.amount),
                      amount(line.tax),
                    ].map((value, index) => (
                      <td key={labels[index + 1]} role="cell">
                        <span
                          className={reviewStyles.cellLabel}
                          aria-hidden="true"
                        >
                          {labels[index + 1]}
                        </span>
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      }
    />
  );
}
