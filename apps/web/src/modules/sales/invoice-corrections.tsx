"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Input, Modal, Select } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { formatExactMoney } from "@/platform/ui/money";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  salesInvoiceCorrectionPreview,
  salesInvoiceCorrectionPreviewInput,
  salesInvoiceCorrectionView,
  type SalesInvoiceCorrection,
  type SalesInvoiceCorrectionContext,
  type SalesInvoiceCorrectionInput,
  type SalesInvoiceCorrectionPreview,
  type SalesInvoiceCorrectionPreviewInput,
} from "../../../../../packages/schemas/src/sales-invoice-correction";
import { displaySalesQuantity } from "./sales-position-values";
import { useWorkDraft } from "./work-tabs";

const copy = {
  de: {
    title: "Rechnung korrigieren",
    history: "Rechnungskorrekturen",
    original: "Originalrechnung",
    empty: "Keine Rechnungskorrekturen gebucht.",
    date: "Korrekturdatum",
    reason: "Begründung",
    kind: "Korrekturart",
    quantity: "Mengenkorrektur",
    value: "Wertkorrektur",
    quantityInput: "Korrekturmenge",
    valueInput: "Nettokorrekturbetrag",
    positions: "Korrigierbare Rechnungspositionen",
    noneEligible: "Für diese Korrekturart sind keine Positionen verfügbar.",
    availableQuantity: "Korrigierbare Menge",
    availableNet: "Korrigierbarer Nettobetrag",
    taxTreatment: "Steuerbehandlung",
    originalTax: "Steuerbehandlung der Originalposition",
    review: "Korrektur prüfen",
    reviewTitle: "Korrekturvorschau",
    book: "Korrektur buchen",
    retry: "Dieselbe Buchung erneut versuchen",
    edit: "Angaben bearbeiten",
    cancel: "Abbrechen",
    busy: "Wird verarbeitet …",
    net: "Nettokorrektur",
    tax: "Steuerkorrektur",
    total: "Korrekturbetrag",
    applied: "Mit Forderung verrechnet",
    credit: "Gebuchtes Kundenguthaben",
    openApplied: "Verrechnung in Finance öffnen",
    openCredit: "Kundenguthaben in Finance öffnen",
    creditNotice:
      "Finance verrechnet den Betrag mit der offenen Forderung. Ein Überschuss wird als Kundenguthaben gebucht. Auszahlung und Warenrückbuchung sind separate Vorgänge.",
    invalid:
      "Prüfe Datum und Begründung und gib für mindestens eine Position eine gültige Korrektur ein.",
    previewFailed: "Die Korrekturvorschau konnte nicht geladen werden.",
    limits: "Prüfe die noch korrigierbaren Mengen und Beträge.",
    postingUnavailable:
      "Konto, Kategorie oder Kostenstelle der ursprünglichen Buchung ist nicht verfügbar.",
    invalidDate: "Wähle ein Korrekturdatum in einer offenen Buchungsperiode.",
    stale:
      "Die Rechnung wurde zwischenzeitlich geändert. Erstelle eine neue Vorschau.",
    denied: "Die Korrektur ist für dich derzeit nicht verfügbar.",
    uncertain:
      "Die Buchung konnte nicht bestätigt werden. Du kannst dieselbe Buchung erneut versuchen.",
    needReview: "Prüfe und bestätige die Korrektur vor der Buchung.",
  },
  en: {
    title: "Correct invoice",
    history: "Invoice corrections",
    original: "Original invoice",
    empty: "No invoice corrections booked.",
    date: "Correction date",
    reason: "Reason",
    kind: "Correction type",
    quantity: "Quantity correction",
    value: "Value correction",
    quantityInput: "Correction quantity",
    valueInput: "Net correction amount",
    positions: "Eligible invoice lines",
    noneEligible: "No lines are eligible for this correction type.",
    availableQuantity: "Correctable quantity",
    availableNet: "Correctable net amount",
    taxTreatment: "Tax treatment",
    originalTax: "Original line tax treatment",
    review: "Review correction",
    reviewTitle: "Correction preview",
    book: "Book correction",
    retry: "Retry the same booking",
    edit: "Edit details",
    cancel: "Cancel",
    busy: "Working…",
    net: "Net correction",
    tax: "Tax correction",
    total: "Correction total",
    applied: "Applied to receivable",
    credit: "Customer credit booked",
    openApplied: "Open applied credit in Finance",
    openCredit: "Open credit in Finance",
    creditNotice:
      "Finance applies the amount to the open receivable and books any excess as a customer credit. Payouts and stock reversals are separate actions.",
    invalid:
      "Check the date and reason and enter a valid correction for at least one line.",
    previewFailed: "The correction preview could not be loaded.",
    limits: "Check the remaining correctable quantities and amounts.",
    postingUnavailable:
      "The original posting account, category or cost centre is unavailable.",
    invalidDate: "Choose a correction date in an open accounting period.",
    stale: "The invoice changed since the preview. Create a new preview.",
    denied: "Invoice correction is currently unavailable to you.",
    uncertain:
      "The booking could not be confirmed. You can retry the same booking.",
    needReview: "Review and confirm the correction before booking.",
  },
};

type Review = {
  input: SalesInvoiceCorrectionPreviewInput;
  preview: SalesInvoiceCorrectionPreview;
};
type Attempt = { request: SalesInvoiceCorrectionInput; review: Review };

function correctionError(error: unknown, labels: (typeof copy)["en"]) {
  if (!(error instanceof ApiError)) return labels.previewFailed;
  if ([401, 403, 404].includes(error.status)) return labels.denied;
  if (
    [
      "SALES_CORRECTION_FINANCE_LINES_UNAVAILABLE",
      "FINANCE_ACCOUNT_ARCHIVED",
    ].includes(error.code)
  )
    return labels.postingUnavailable;
  if (/DATE_INVALID|PERIOD_CLOSED/u.test(error.code)) return labels.invalidDate;
  if (error.status === 409) return labels.stale;
  if ([400, 422].includes(error.status)) return labels.limits;
  return labels.previewFailed;
}

function CorrectionDate({ value }: { value: string }) {
  const { locale } = useWorkspace();
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(value))}
    </time>
  );
}

function CorrectionAmounts({
  correction,
}: {
  correction: SalesInvoiceCorrectionPreview | SalesInvoiceCorrection;
}) {
  const { locale } = useWorkspace();
  const labels = copy[locale];
  const format = (amount: string) =>
    formatExactMoney(amount, correction.currency, locale);
  return (
    <dl className="record-detail min-w-0">
      <div>
        <dt>{labels.net}</dt>
        <dd>{format(correction.netMicros)}</dd>
      </div>
      <div>
        <dt>{labels.tax}</dt>
        <dd>{format(correction.taxMicros)}</dd>
      </div>
      <div>
        <dt>{labels.total}</dt>
        <dd className="[font-weight:var(--ods-weight-semibold)]">{format(correction.totalMicros)}</dd>
      </div>
    </dl>
  );
}

function CorrectionLines({
  correction,
}: {
  correction: SalesInvoiceCorrectionPreview | SalesInvoiceCorrection;
}) {
  const { locale } = useWorkspace();
  return (
    <ul className="work-stack">
      {correction.lines.map((line) => (
        <li key={line.positionId} className="min-w-0 [overflow-wrap:anywhere]">
          <span className="[font-weight:var(--ods-weight-medium)]">{line.description}</span>
          {" · "}
          {line.quantity && (
            <>
              {displaySalesQuantity(line.quantity, locale)} {line.unitCode}
              {" · "}
            </>
          )}
          {formatExactMoney(line.netMicros, correction.currency, locale)}
        </li>
      ))}
    </ul>
  );
}

export function InvoiceCorrectionsPanel({
  context,
  reference,
  correctionId,
}: {
  context: SalesInvoiceCorrectionContext;
  reference: string;
  correctionId?: string;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const labels = copy[locale];
  const heading = useRef<HTMLHeadingElement>(null);
  const items = correctionId
    ? context.corrections.filter(({ id }) => id === correctionId)
    : context.corrections;
  useEffect(() => {
    if (correctionId) heading.current?.focus();
  }, [correctionId]);
  const financeHref = (id: string) =>
    `${hrefOf("finance.invoices")}?${new URLSearchParams({ invoice: id })}`;
  return (
    <section
      className="work-stack min-w-0"
      aria-label={labels.history}
      data-testid="sales-invoice-corrections"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{labels.history}</h3>
      {items.length > 0 ? (
        <ul className="work-stack">
          {items.map((correction) => (
            <li
              key={correction.id}
              data-correction-id={correction.id}
              className="work-stack min-w-0 rounded border border-ods-border-default p-ods-12"
            >
              <div className="work-inline min-w-0 flex-wrap">
                {correctionId ? (
                  <h4
                    ref={heading}
                    tabIndex={-1}
                    className="[font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]"
                  >
                    {correction.number}
                  </h4>
                ) : (
                  <strong className="[overflow-wrap:anywhere]">
                    {correction.number}
                  </strong>
                )}
                <Badge>{labels[correction.kind]}</Badge>
                <CorrectionDate value={correction.issueDate} />
              </div>
              <dl className="record-detail min-w-0">
                <div>
                  <dt>{labels.original}</dt>
                  <dd className="[overflow-wrap:anywhere]">{reference}</dd>
                </div>
                <div>
                  <dt>{labels.taxTreatment}</dt>
                  <dd>{labels.originalTax}</dd>
                </div>
                <div>
                  <dt>{labels.reason}</dt>
                  <dd className="[overflow-wrap:anywhere]">
                    {correction.reason}
                  </dd>
                </div>
              </dl>
              <CorrectionLines correction={correction} />
              <CorrectionAmounts correction={correction} />
              <dl className="record-detail min-w-0">
                <div>
                  <dt>{labels.applied}</dt>
                  <dd>
                    {formatExactMoney(
                      correction.appliedAmountMicros,
                      correction.currency,
                      locale,
                    )}
                    {correction.appliedCreditInvoiceId && (
                      <>
                        {" · "}
                        <AppLink
                          className="text-link"
                          href={financeHref(correction.appliedCreditInvoiceId)}
                        >
                          {labels.openApplied}
                        </AppLink>
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{labels.credit}</dt>
                  <dd data-testid="sales-invoice-customer-credit">
                    {formatExactMoney(
                      correction.customerCreditAmountMicros,
                      correction.currency,
                      locale,
                    )}
                    {correction.customerCreditInvoiceId && (
                      <>
                        {" · "}
                        <AppLink
                          className="text-link"
                          href={financeHref(correction.customerCreditInvoiceId)}
                        >
                          {labels.openCredit}
                        </AppLink>
                      </>
                    )}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ods-label text-ods-muted-text">{labels.empty}</p>
      )}
    </section>
  );
}

export function InvoiceCorrectionAction({
  context,
  path,
  reference,
  onBooked,
}: {
  context: SalesInvoiceCorrectionContext;
  path: string;
  reference: string;
  onBooked: (correction: SalesInvoiceCorrection) => void;
}) {
  const { locale, project } = useWorkspace();
  const labels = copy[locale];
  const [attempt, setAttempt] = useWorkDraft<Attempt | null>(
    `invoice-correction:${context.originalInvoiceId}`,
    "booking",
    null,
  );
  const [initialDate] = useState(() => {
    const today = new Date().toLocaleDateString("sv-SE", {
      timeZone: project.timezone,
    });
    return today < context.issueDate ? context.issueDate : today;
  });
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"quantity" | "value">("value");
  const [issueDate, setIssueDate] = useState(initialDate);
  const [reason, setReason] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operation = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const kindSelect = useRef<HTMLSelectElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const shownReview = attempt?.review ?? review;
  const hasDraft =
    issueDate !== initialDate ||
    kind !== "value" ||
    Boolean(reason.trim()) ||
    Object.values(quantities).some(Boolean) ||
    Object.values(values).some(Boolean);
  const available = (
    line: SalesInvoiceCorrectionContext["lines"][number],
    mode: typeof kind,
  ) =>
    /[1-9]/.test(
      mode === "quantity" ? line.availableQuantity : line.availableNetMicros,
    );
  const eligible = context.lines.filter((line) => available(line, kind));
  const canStart =
    context.canBook &&
    (Boolean(attempt) ||
      context.lines.some(
        (line) => available(line, "value") || available(line, "quantity"),
      ));

  function reset() {
    setIssueDate(initialDate);
    setReason("");
    setKind("value");
    setQuantities({});
    setValues({});
    setReview(null);
    setError("");
  }

  const transition = useRecordTransition({
    dirty: open && hasDraft && !attempt,
    saving: busy,
    save: async () => false,
    discard: reset,
    locale,
    saveBlockReason: labels.needReview,
  });

  useEffect(() => {
    if (!open) return;
    if (shownReview) reviewHeading.current?.focus();
    else kindSelect.current?.focus();
  }, [open, shownReview]);

  useEffect(() => {
    if (open && error) errorSummary.current?.focus();
  }, [open, error]);

  function close() {
    if (operation.current) return;
    transition.run(() => {
      reset();
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    });
  }

  async function run(task: () => Promise<void>) {
    if (operation.current || !context.canBook) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt) return;
    const entries = kind === "quantity" ? quantities : values;
    const lines = eligible.flatMap(({ positionId }) => {
      const value = entries[positionId]?.trim().replace(",", ".");
      if (!value) return [];
      return [
        kind === "quantity"
          ? { positionId, quantity: value }
          : { positionId, netAmount: value },
      ];
    });
    const parsed = salesInvoiceCorrectionPreviewInput.safeParse({
      issueDate,
      reason: reason.trim(),
      kind,
      taxTreatment: "original_tax",
      lines,
    });
    if (!parsed.success) {
      setError(labels.invalid);
      return;
    }
    void run(async () => {
      try {
        const result = salesInvoiceCorrectionPreview.parse(
          await post<unknown>(`${path}/preview`, parsed.data),
        );
        if (
          result.kind !== parsed.data.kind ||
          result.currency !== context.currency ||
          result.issueDate !== parsed.data.issueDate ||
          result.lines.length !== parsed.data.lines.length ||
          result.lines.some(
            (line) =>
              !parsed.data.lines.some(
                ({ positionId }) => positionId === line.positionId,
              ),
          )
        )
          throw new Error("Correction preview mismatch");
        setReview({ input: parsed.data, preview: result });
      } catch (failure) {
        setError(correctionError(failure, labels));
      }
    });
  }

  function book() {
    if (!shownReview) return;
    const next = attempt ?? {
      review: shownReview,
      request: {
        ...shownReview.input,
        requestId: crypto.randomUUID(),
        approvalHash: shownReview.preview.approvalHash,
        confirmed: true as const,
      },
    };
    void run(async () => {
      setAttempt(next);
      try {
        const correction = salesInvoiceCorrectionView.parse(
          await post<unknown>(path, next.request),
        );
        if (correction.originalInvoiceId !== context.originalInvoiceId)
          throw new Error("Correction receipt mismatch");
        setAttempt(null);
        reset();
        setOpen(false);
        onBooked(correction);
      } catch (failure) {
        const rejected =
          failure instanceof ApiError &&
          [400, 401, 403, 404, 409, 422].includes(failure.status);
        const definitive =
          rejected && (!attempt || [400, 409, 422].includes(failure.status));
        if (definitive) {
          setAttempt(null);
          setReview(null);
        }
        setError(
          rejected ? correctionError(failure, labels) : labels.uncertain,
        );
      }
    });
  }

  if (!canStart) return null;
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        size="sm"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
        onClick={() => setOpen(true)}
      >
        {labels.title}
      </Button>
      {open && (
        <Modal
          title={labels.title}
          description={reference}
          onClose={close}
          wide
        >
          <div className="work-stack min-w-0" aria-busy={busy}>
            {error && (
              <div ref={errorSummary} tabIndex={-1}>
                <Alert kind="error">{error}</Alert>
              </div>
            )}
            {shownReview ? (
              <section
                className="work-stack min-w-0"
                data-testid="sales-invoice-correction-preview"
              >
                <h3 ref={reviewHeading} tabIndex={-1} className="[font-weight:var(--ods-weight-semibold)]">
                  {labels.reviewTitle}
                </h3>
                <dl className="record-detail min-w-0">
                  <div>
                    <dt>{labels.kind}</dt>
                    <dd>{labels[shownReview.input.kind]}</dd>
                  </div>
                  <div>
                    <dt>{labels.date}</dt>
                    <dd>
                      <CorrectionDate value={shownReview.input.issueDate} />
                    </dd>
                  </div>
                  <div>
                    <dt>{labels.reason}</dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {shownReview.input.reason}
                    </dd>
                  </div>
                  <div>
                    <dt>{labels.taxTreatment}</dt>
                    <dd>{labels.originalTax}</dd>
                  </div>
                </dl>
                <CorrectionLines correction={shownReview.preview} />
                <CorrectionAmounts correction={shownReview.preview} />
                <p className="text-ods-label text-ods-muted-text">
                  {labels.creditNotice}
                </p>
                <FormActions>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={close}
                  >
                    {labels.cancel}
                  </Button>
                  {!attempt && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setReview(null)}
                    >
                      {labels.edit}
                    </Button>
                  )}
                  <Button type="button" disabled={busy} onClick={book}>
                    {busy ? labels.busy : attempt ? labels.retry : labels.book}
                  </Button>
                </FormActions>
              </section>
            ) : (
              <form className="work-stack min-w-0" onSubmit={preview}>
                <fieldset disabled={busy} className="work-stack min-w-0">
                  <div className="grid gap-ods-12 orbit-shipment-parcel-wide:grid-cols-2">
                    <label className="grid gap-ods-4">
                      {labels.kind}
                      <Select
                        density="compact"
                        ref={kindSelect}
                        aria-label={labels.kind}
                        value={kind}
                        onChange={(event) =>
                          setKind(
                            event.currentTarget.value === "quantity"
                              ? "quantity"
                              : "value",
                          )
                        }
                      >
                        <option value="quantity">{labels.quantity}</option>
                        <option value="value">{labels.value}</option>
                      </Select>
                    </label>
                    <label className="grid gap-ods-4">
                      {labels.date}
                      <Input
                        type="date"
                        aria-label={labels.date}
                        min={context.issueDate}
                        required
                        value={issueDate}
                        onChange={(event) =>
                          setIssueDate(event.currentTarget.value)
                        }
                      />
                    </label>
                  </div>
                  <label className="grid gap-ods-4">
                    {labels.reason}
                    <Input
                      required
                      minLength={3}
                      maxLength={500}
                      value={reason}
                      onChange={(event) => setReason(event.currentTarget.value)}
                    />
                  </label>
                  <fieldset className="work-stack min-w-0">
                    <legend className="mb-ods-8 [font-weight:var(--ods-weight-semibold)]">
                      {labels.positions}
                    </legend>
                    {eligible.length === 0 && (
                      <p className="text-ods-label text-ods-muted-text">
                        {labels.noneEligible}
                      </p>
                    )}
                    {eligible.map((line) => {
                      const quantity = kind === "quantity";
                      const name = quantity
                        ? labels.quantityInput
                        : labels.valueInput;
                      const availableValue = quantity
                        ? [
                            displaySalesQuantity(
                              line.availableQuantity,
                              locale,
                            ),
                            line.unitCode,
                          ]
                            .filter(Boolean)
                            .join(" ")
                        : formatExactMoney(
                            line.availableNetMicros,
                            context.currency,
                            locale,
                          );
                      const entries = quantity ? quantities : values;
                      const setEntries = quantity ? setQuantities : setValues;
                      return (
                        <label
                          key={line.positionId}
                          className="grid min-w-0 gap-ods-4 rounded border border-ods-border-default p-ods-12"
                        >
                          <span className="[overflow-wrap:anywhere]">
                            {line.description}
                          </span>
                          <span className="text-ods-label text-ods-muted-text">
                            {quantity
                              ? labels.availableQuantity
                              : labels.availableNet}{" "}
                            {availableValue}
                          </span>
                          <span>{name}</span>
                          <Input
                            aria-label={`${name}: ${line.description}`}
                            inputMode="decimal"
                            maxLength={32}
                            value={entries[line.positionId] ?? ""}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setEntries((previous) => ({
                                ...previous,
                                [line.positionId]: value,
                              }));
                            }}
                          />
                        </label>
                      );
                    })}
                  </fieldset>
                </fieldset>
                <FormActions>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={close}
                  >
                    {labels.cancel}
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy || eligible.length === 0}
                  >
                    {busy ? labels.busy : labels.review}
                  </Button>
                </FormActions>
              </form>
            )}
          </div>
        </Modal>
      )}
      {transition.dialog}
    </>
  );
}
