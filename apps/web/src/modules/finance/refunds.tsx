"use client";

import { DateField } from "@/components/ui/date-field";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { FinanceRefundStatus } from "@/platform/ui/finance-refund-status";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  financeRefundActionReceipt,
  financeRefundApproveInput,
  financeRefundOutcomeInput,
  financeRefundPrepareInput,
  type FinanceRefundApproveInput,
  type FinanceRefundContext,
  type FinanceRefundIntent,
  type FinanceRefundOutcomeInput,
  type FinanceRefundPrepareInput,
} from "../../../../../packages/schemas/src/finance-refunds";
import { amountMicros, microsToInput, rateText } from "./amount";
import { financePath, type Account } from "./api";
import { formatMoney } from "./money";

const copy = {
  de: {
    title: "Rückerstattungen",
    open: "Offenes Kundenguthaben",
    reserved: "Für Rückerstattungen reserviert",
    available: "Erstattbares Guthaben",
    none: "Keine Rückerstattung erfasst.",
    prepare: "Rückerstattung vorbereiten",
    approve: "Rückerstattung freigeben",
    executed: "Rückerstattung bestätigen",
    unknown: "Unbekannten Ausgang erfassen",
    failed: "Fehlgeschlagene Rückerstattung erfassen",
    amount: "Erstattungsbetrag",
    reason: "Begründung",
    account: "Zahlungskonto",
    chooseAccount: "Konto auswählen",
    paidOn: "Ausführungsdatum",
    externalReference: "Externe Belegreferenz",
    evidenceReference: "Referenz des Nachweises",
    exchangeRate: "Wechselkurs",
    history: "Verlauf",
    cancel: "Abbrechen",
    busy: "Wird gespeichert …",
    retry: "Dieselbe Aktion erneut versuchen",
    approvedCopy:
      "Gib die geplante Rückerstattung hier frei. Die Auszahlung wird separat belegt.",
    manualCopy:
      "Erfasse eine bereits extern ausgeführte Auszahlung mit ihrem Beleg.",
    unknownCopy: "Der reservierte Betrag bleibt bis zur Klärung gesperrt.",
    failedCopy:
      "Gib einen Nachweis an, dass die Auszahlung nicht ausgeführt wurde.",
    confirmApproval: "Ich gebe diese Rückerstattung frei.",
    confirmExecuted: "Ich bestätige die belegte externe Auszahlung.",
    confirmUnknown: "Ich bestätige den unbekannten Ausgang.",
    confirmFailed: "Ich bestätige, dass keine Auszahlung erfolgt ist.",
    unknownHelp:
      "Der Ausgang ist ungeklärt. Prüfe den externen Beleg, bevor du die Rückerstattung abschließt.",
    invalid: "Prüfe die Beträge und die erforderlichen Nachweise.",
    invalidAccount: "Wähle ein verfügbares Zahlungskonto.",
    limits:
      "Der verfügbare Guthabenbetrag hat sich geändert. Prüfe die aktuellen Beträge.",
    conflict:
      "Der Vorgang wurde zwischenzeitlich geändert oder der Nachweis wurde bereits verwendet. Prüfe den aktuellen Status.",
    denied: "Du hast derzeit keine Berechtigung für diese Aktion.",
    uncertain:
      "Die Antwort konnte nicht bestätigt werden. Wiederhole dieselbe Aktion, um ihren Status zu ermitteln.",
    invalidDate:
      "Wähle ein gültiges Ausführungsdatum in einer offenen Buchungsperiode.",
    referenceUsed: "Diese externe Referenz wurde bereits erfasst.",
    invalidRate: "Ergänze einen gültigen Wechselkurs.",
    noSave: "Speichere die Zahlungsentscheidung im Rückerstattungsdialog.",
    done: "Rückerstattung aktualisiert.",
  },
  en: {
    title: "Refunds",
    open: "Open customer credit",
    reserved: "Reserved for refunds",
    available: "Refundable credit",
    none: "No refund recorded.",
    prepare: "Prepare refund",
    approve: "Approve refund",
    executed: "Confirm refund",
    unknown: "Report unknown outcome",
    failed: "Report failed refund",
    amount: "Refund amount",
    reason: "Reason",
    account: "Payment account",
    chooseAccount: "Choose an account",
    paidOn: "Execution date",
    externalReference: "External reference",
    evidenceReference: "Evidence reference",
    exchangeRate: "Exchange rate",
    history: "History",
    cancel: "Cancel",
    busy: "Saving…",
    retry: "Retry the same action",
    approvedCopy:
      "Approve the planned refund here. Record the payout separately when its execution is verified.",
    manualCopy:
      "Record an external payout that has already been executed and verified.",
    unknownCopy:
      "The reserved amount stays locked until the outcome is resolved.",
    failedCopy: "Provide evidence that the payout did not execute.",
    confirmApproval: "I approve this refund.",
    confirmExecuted: "I confirm the verified external payout.",
    confirmUnknown: "I confirm that the outcome is unknown.",
    confirmFailed: "I confirm that the payout did not execute.",
    unknownHelp:
      "The outcome is unresolved. Check the external evidence before closing this refund.",
    invalid: "Check the amount and the required evidence.",
    invalidAccount: "Choose an available payment account.",
    limits: "Available credit has changed. Check the current amounts.",
    conflict:
      "The refund changed or the reference was already used. Check the current status.",
    denied: "This action is currently unavailable to you.",
    uncertain:
      "The response could not be confirmed. Retry the same action to find its status.",
    invalidDate: "Choose a valid execution date in an open accounting period.",
    referenceUsed: "This external reference has already been recorded.",
    invalidRate: "Enter a valid exchange rate.",
    noSave: "Save the payment decision in the refund dialog.",
    done: "Refund updated.",
  },
} as const;

type RefundAction =
  | { kind: "prepare" }
  | {
      kind: "approve" | "executed" | "unknown" | "failed";
      intent: FinanceRefundIntent;
    };
type RefundRequest = {
  path: string;
  body:
    | FinanceRefundPrepareInput
    | FinanceRefundApproveInput
    | FinanceRefundOutcomeInput;
};

function errorMessage(
  error: ApiError,
  labels: (typeof copy)["en"] | (typeof copy)["de"],
) {
  if ([401, 403, 404].includes(error.status)) return labels.denied;
  if (error.code === "FX_RATE_MISSING") return labels.invalidRate;
  if (error.code === "FINANCE_REFUND_REFERENCE_CONFLICT")
    return labels.referenceUsed;
  if (/DATE_INVALID|PERIOD_CLOSED/u.test(error.code)) return labels.invalidDate;
  if (/BALANCE|AMOUNT|EXCEEDS|INSUFFICIENT/u.test(error.code))
    return labels.limits;
  if (error.status === 409) return labels.conflict;
  return labels.invalid;
}

export function FinanceRefundPanel({
  invoiceId,
  reference,
  canWrite,
  accounts,
  baseCurrency,
  disabled,
  onChanged,
}: {
  invoiceId: string;
  reference: string;
  canWrite: boolean;
  accounts: Account[];
  baseCurrency: string;
  disabled: boolean;
  onChanged: (message: string) => void;
}) {
  const { project, locale } = useWorkspace();
  const labels = copy[locale];
  const base = financePath(
    project.id,
    `/invoices/${encodeURIComponent(invoiceId)}/refunds`,
  );
  const refunds = useResource<FinanceRefundContext>(base);
  const current =
    refunds.path === base && refunds.data?.creditInvoiceId === invoiceId
      ? refunds.data
      : null;
  const error = refunds.errorPath === base ? refunds.error : null;
  const [action, setAction] = useState<RefundAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<RefundRequest | null>(null);
  const [needRate, setNeedRate] = useState(false);
  const lock = useRef(false);
  const errorRegion = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const invoking = useRef<HTMLButtonElement | null>(null);
  const managing = canWrite && current?.canManage === true && !error;

  function reset() {
    setAction(null);
    setDirty(false);
    setNotice(null);
    setAttempt(null);
    setNeedRate(false);
  }

  const transitions = useRecordTransition({
    dirty: managing && (dirty || Boolean(attempt)),
    saving: busy,
    save: async () => false,
    discard: reset,
    locale,
    saveBlockReason: attempt ? labels.uncertain : labels.noSave,
  });

  useEffect(() => {
    if (notice) errorRegion.current?.focus();
  }, [notice]);

  function begin(next: RefundAction, origin: HTMLButtonElement) {
    if (!managing || disabled || refunds.loading || lock.current) return;
    invoking.current = origin;
    reset();
    setAction(next);
  }

  function close() {
    if (lock.current) return;
    transitions.run(() => {
      reset();
      window.requestAnimationFrame(() => invoking.current?.focus());
    });
  }

  async function send(request: RefundRequest) {
    if (!managing || disabled || lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = financeRefundActionReceipt.parse(
        await post(request.path, request.body),
      );
      if (result.creditInvoiceId !== invoiceId)
        throw new Error("Refund record mismatch");
      reset();
      refunds.refresh();
      onChanged(labels.done);
      window.requestAnimationFrame(() => heading.current?.focus());
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        [400, 401, 403, 404, 409, 422].includes(failure.status)
      ) {
        // Loss of access does not prove that the preceding ambiguous write failed.
        if ([400, 409, 422].includes(failure.status) || !attempt)
          setAttempt(null);
        if (failure.code === "FX_RATE_MISSING") setNeedRate(true);
        if ([401, 403, 404, 409].includes(failure.status)) refunds.refresh();
        setNotice(errorMessage(failure, labels));
      } else {
        setAttempt(request);
        setNotice(labels.uncertain);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !current || lock.current) return;
    if (attempt) {
      void send(attempt);
      return;
    }
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const requestId = crypto.randomUUID();
    let path = base;
    let input;
    if (action.kind === "prepare") {
      const amount = amountMicros(text("amount"), current.currency);
      if (
        amount === null ||
        amount <= 0n ||
        amount > BigInt(current.availableMicros)
      ) {
        setNotice(labels.limits);
        return;
      }
      input = financeRefundPrepareInput.safeParse({
        requestId,
        amountMicros: amount.toString(),
        reason: text("reason"),
      });
    } else {
      const confirmed = form.get("confirmed") === "on";
      const operation = `${base}/${encodeURIComponent(action.intent.id)}`;
      if (action.kind === "approve") {
        path = `${operation}/approve`;
        input = financeRefundApproveInput.safeParse({ requestId, confirmed });
      } else if (action.kind === "executed") {
        path = `${operation}/outcome`;
        const accountId = text("accountId");
        const rawRate = text("rateOverride");
        const rateOverride = rawRate ? rateText(rawRate) : undefined;
        if (rawRate && !rateOverride) {
          setNotice(labels.invalidRate);
          return;
        }
        if (!eligibleAccounts.some(({ id }) => id === accountId)) {
          setNotice(labels.invalidAccount);
          return;
        }
        input = financeRefundOutcomeInput.safeParse({
          requestId,
          confirmed,
          outcome: action.kind,
          accountId,
          paidOn: text("paidOn"),
          externalReference: text("externalReference"),
          ...(rateOverride ? { rateOverride } : {}),
        });
      } else {
        path = `${operation}/outcome`;
        input = financeRefundOutcomeInput.safeParse({
          requestId,
          confirmed,
          outcome: action.kind,
          evidenceReference: text("evidenceReference"),
          reason: text("reason"),
        });
      }
    }
    if (!input.success) {
      setNotice(labels.invalid);
      return;
    }
    void send({ path, body: input.data });
  }

  if (error && [401, 403, 404].includes(error.status)) return null;
  const active = current?.intents.find(
    ({ status }) =>
      status === "prepared" || status === "approved" || status === "unknown",
  );
  const eligibleAccounts = accounts.filter(
    (account) =>
      account.paymentAccount &&
      !account.archivedAt &&
      (!account.currency || account.currency === current?.currency),
  );
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: project.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const description = action
    ? {
        prepare: undefined,
        approve: labels.approvedCopy,
        executed: labels.manualCopy,
        unknown: labels.unknownCopy,
        failed: labels.failedCopy,
      }[action.kind]
    : undefined;
  const confirmation =
    action &&
    {
      prepare: "",
      approve: labels.confirmApproval,
      executed: labels.confirmExecuted,
      unknown: labels.confirmUnknown,
      failed: labels.confirmFailed,
    }[action.kind];

  function button(kind: RefundAction["kind"], intent?: FinanceRefundIntent) {
    return (
      <Button
        type="button"
        variant={
          kind === "unknown" || kind === "failed" ? "outline" : "default"
        }
        disabled={disabled || refunds.loading || busy}
        onClick={(event) => {
          if (kind === "prepare") begin({ kind }, event.currentTarget);
          else if (intent) begin({ kind, intent }, event.currentTarget);
        }}
      >
        {labels[kind]}
      </Button>
    );
  }

  return (
    <section
      className="work-stack min-w-0"
      aria-label={labels.title}
      data-testid="finance-credit-refunds"
    >
      <h3 ref={heading} tabIndex={-1}>
        {labels.title}
      </h3>
      {error ? (
        <ResourceError error={error} retry={refunds.refresh} />
      ) : current ? (
        <>
          <dl className="finance-sums">
            <div>
              <dt>{labels.open}</dt>
              <dd>
                {formatMoney(current.openMicros, current.currency, locale)}
              </dd>
            </div>
            <div>
              <dt>{labels.reserved}</dt>
              <dd>
                {formatMoney(current.reservedMicros, current.currency, locale)}
              </dd>
            </div>
            <div>
              <dt>{labels.available}</dt>
              <dd>
                {formatMoney(current.availableMicros, current.currency, locale)}
              </dd>
            </div>
          </dl>
          {current.intents.length ? (
            <ul className="m-0 list-none space-y-[var(--ods-space-12)] p-0">
              {current.intents.map((intent) => (
                <li
                  key={intent.id}
                  className="work-stack min-w-0 rounded-lg border p-[var(--ods-space-12)]"
                  data-testid="finance-refund-intent"
                  data-status={intent.status}
                >
                  <div className="flex flex-wrap items-center gap-[var(--ods-space-8)]">
                    <FinanceRefundStatus
                      status={intent.status}
                      locale={locale}
                    />
                    <strong>
                      {formatMoney(
                        intent.amountMicros,
                        intent.currency,
                        locale,
                      )}
                    </strong>
                    <time
                      className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground"
                      dateTime={intent.updatedAt}
                    >
                      {date.format(new Date(intent.updatedAt))}
                    </time>
                  </div>
                  <p className="text-[length:var(--ods-font-size-metadata)] [overflow-wrap:anywhere]">
                    {intent.reason}
                  </p>
                  {intent.externalReference && (
                    <dl className="record-detail">
                      <div>
                        <dt>{labels.externalReference}</dt>
                        <dd className="[overflow-wrap:anywhere]">
                          {intent.externalReference}
                        </dd>
                      </div>
                    </dl>
                  )}
                  {intent.events.length > 1 && (
                    <details>
                      <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-[var(--ods-space-8)]">
                        {labels.history}
                      </summary>
                      <ol className="m-0 list-none space-y-[var(--ods-space-8)] p-0">
                        {intent.events.map((event) => (
                          <li
                            key={event.id}
                            className="flex flex-wrap items-baseline gap-[var(--ods-space-8)] text-[length:var(--ods-font-size-metadata)] [overflow-wrap:anywhere]"
                          >
                            <FinanceRefundStatus
                              status={event.status}
                              locale={locale}
                            />
                            <time dateTime={event.occurredAt}>
                              {date.format(new Date(event.occurredAt))}
                            </time>
                            {event.externalReference && (
                              <span>
                                {labels.externalReference}{" "}
                                {event.externalReference}
                              </span>
                            )}
                            {event.evidenceReference && (
                              <span>
                                {labels.evidenceReference}{" "}
                                {event.evidenceReference}
                              </span>
                            )}
                            {event.reason && <span>{event.reason}</span>}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                  {intent.status === "unknown" && (
                    <Alert kind="warning">{labels.unknownHelp}</Alert>
                  )}
                  {managing && active?.id === intent.id && (
                    <div className="finance-detail-actions">
                      {intent.status === "prepared" &&
                        button("approve", intent)}
                      {intent.status !== "prepared" &&
                        button("executed", intent)}
                      {intent.status === "approved" &&
                        button("unknown", intent)}
                      {button("failed", intent)}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="panel-note">{labels.none}</p>
          )}
          {managing && !active && BigInt(current.availableMicros) > 0n && (
            <div className="finance-detail-actions">{button("prepare")}</div>
          )}
          {managing && action && (
            <Modal
              title={labels[action.kind]}
              description={reference}
              onClose={close}
            >
              <form
                className="work-stack min-w-0"
                data-testid="finance-refund-form"
                onSubmit={submit}
                onChange={() => setDirty(true)}
              >
                {description && (
                  <p className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground">{description}</p>
                )}
                {action.kind !== "prepare" && (
                  <strong>
                    {formatMoney(
                      action.intent.amountMicros,
                      action.intent.currency,
                      locale,
                    )}
                  </strong>
                )}
                {notice && (
                  <div ref={errorRegion} tabIndex={-1}>
                    <Alert kind="error">{notice}</Alert>
                  </div>
                )}
                <fieldset
                  className="work-stack min-w-0"
                  disabled={busy || Boolean(attempt)}
                >
                  {action.kind === "prepare" && (
                    <label className="work-stack">
                      <span>{labels.amount}</span>
                      <Input
                        name="amount"
                        inputMode="decimal"
                        defaultValue={microsToInput(
                          current.availableMicros,
                          current.currency,
                        )}
                        required
                      />
                    </label>
                  )}
                  {(action.kind === "prepare" ||
                    action.kind === "failed" ||
                    action.kind === "unknown") && (
                    <label className="work-stack">
                      <span>{labels.reason}</span>
                      <Textarea name="reason" maxLength={500} required />
                    </label>
                  )}
                  {(action.kind === "failed" || action.kind === "unknown") && (
                    <label className="work-stack">
                      <span>{labels.evidenceReference}</span>
                      <Input
                        name="evidenceReference"
                        maxLength={200}
                        required
                      />
                    </label>
                  )}
                  {action.kind === "executed" && (
                    <>
                      <label className="work-stack">
                        <span>{labels.externalReference}</span>
                        <Input
                          name="externalReference"
                          maxLength={200}
                          required
                        />
                      </label>
                      <label className="work-stack">
                        <span>{labels.account}</span>
                        <Select
                          name="accountId"
                          defaultValue=""
                          required
                        >
                          <option value="">{labels.chooseAccount}</option>
                          {eligibleAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.code} {account.name}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <DateField
                        fieldClassName="work-stack"
                        label={labels.paidOn}
                        locale={locale}
                        name="paidOn"
                        defaultValue={today}
                        max={today}
                        required
                      />
                      {(needRate || baseCurrency !== current.currency) && (
                        <label className="work-stack">
                          <span>{labels.exchangeRate}</span>
                          <Input
                            name="rateOverride"
                            inputMode="decimal"
                            required={needRate}
                          />
                        </label>
                      )}
                    </>
                  )}
                  {confirmation && (
                    <label className="support-check">
                      <Checkbox name="confirmed" required />
                      {confirmation}
                    </label>
                  )}
                </fieldset>
                <div className="flex flex-wrap justify-end gap-[var(--ods-space-8)]">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={close}
                  >
                    {labels.cancel}
                  </Button>
                  <Button type="submit" disabled={busy || disabled}>
                    {busy
                      ? labels.busy
                      : attempt
                        ? labels.retry
                        : labels[action.kind]}
                  </Button>
                </div>
              </form>
            </Modal>
          )}
          {transitions.dialog}
        </>
      ) : (
        <Skeleton />
      )}
    </section>
  );
}
