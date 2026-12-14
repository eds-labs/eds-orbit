"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useMutation, useResource } from "@/lib/api";
import { formatExactMoney } from "@/platform/ui/money";
import { parseAmount } from "../../../../../packages/money/src/index";
import type {
  FinanceAdvanceDetailView,
  FinanceAdvanceReceiptView,
  SalesOrderAdvanceView,
} from "../../../../../packages/schemas/src/sales-order-advance";
import { financePath } from "./api";

type Advance = SalesOrderAdvanceView;
type Receipt = FinanceAdvanceReceiptView;
type ReceiptAction = "allocate" | "deallocate" | "reverse";

const copy = {
  de: {
    title: "Vorkasse",
    required: "Angeforderte Anzahlung",
    effective: "Wirksam zugeordnete Eingänge",
    available: "Noch unverrechnetes Guthaben",
    profile: "Testprofil",
    request: "Anzahlung anfordern",
    rerequest: "Anzahlung erneut anfordern",
    receipts: "Anzahlungseingänge in Finance",
    receiptRevision: "Auftragsrevision der Anzahlung",
    revisionLabel: (version: number, current: boolean) =>
      current ? `Revision ${version} (aktuell)` : `Revision ${version}`,
    priorRequest:
      "Neue Eingänge und Zuordnungen erfordern eine aktuelle Anzahlungsanforderung.",
    amount: "Betrag (EUR)",
    reference: "Banktransaktionsreferenz",
    valueDate: "Wertstellung",
    journal: "Journal-ID der vorhandenen Buchung (optional)",
    record: "Eingang bestätigen",
    confirmRequest: "Anforderung speichern",
    cancel: "Abbrechen",
    close: "Schließen",
    back: "Zurück zu den Eingängen",
    loading: "Anzahlungseingänge werden geladen …",
    loadFailed: "Die Anzahlungseingänge konnten nicht geladen werden.",
    retry: "Erneut versuchen",
    empty: "Es sind noch keine Anzahlungseingänge erfasst.",
    saveFailed: "Der Vorgang konnte nicht gespeichert werden.",
    forbidden:
      "Der Vorgang ist mit den aktuellen Berechtigungen nicht verfügbar.",
    conflict:
      "Der Vorgang hat sich geändert oder die Referenz ist bereits belegt. Prüfe den aktuellen Stand.",
    invalid: "Prüfe Betrag, Datum und Referenz.",
    pdf: "Beleg als PDF",
    net: "Netto",
    tax: "Steuer",
    reversalReference: "Referenz der Rücknahme",
    statuses: {
      no_request: "Keine Anzahlung angefordert",
      held: "Lieferung gesperrt",
      satisfied: "Vorkassebedingung erfüllt",
      unavailable: "Vorkassestatus nicht verfügbar",
      revision_changed: "Auftrag geändert. Lieferung gesperrt.",
    },
    states: {
      unassigned: "Unzugeordnet",
      assigned: "Zugeordnet",
      reversed: "Zurückgenommen",
    },
    actions: {
      allocate: "Eingang zuordnen",
      deallocate: "Zuordnung aufheben",
      reverse: "Eingang zurücknehmen",
    },
  },
  en: {
    title: "Advance payment",
    required: "Requested advance",
    effective: "Effective assigned receipts",
    available: "Unapplied advance balance",
    profile: "Test profile",
    request: "Request advance",
    rerequest: "Renew advance request",
    receipts: "Advance receipts in Finance",
    receiptRevision: "Advance request revision",
    revisionLabel: (version: number, current: boolean) =>
      current ? `Revision ${version} (current)` : `Revision ${version}`,
    priorRequest:
      "Confirming and assigning receipts requires a current advance request.",
    amount: "Amount (EUR)",
    reference: "Bank transaction reference",
    valueDate: "Value date",
    journal: "Existing posting journal ID (optional)",
    record: "Confirm receipt",
    confirmRequest: "Save request",
    cancel: "Cancel",
    close: "Close",
    back: "Back to receipts",
    loading: "Loading advance receipts…",
    loadFailed: "The advance receipts could not be loaded.",
    retry: "Try again",
    empty: "No advance receipts have been recorded.",
    saveFailed: "The action could not be saved.",
    forbidden: "The action is unavailable with your current permissions.",
    conflict:
      "The record changed or the reference is already in use. Review the current state.",
    invalid: "Review the amount, date and reference.",
    pdf: "Receipt PDF",
    net: "Net",
    tax: "Tax",
    reversalReference: "Reversal reference",
    statuses: {
      no_request: "No advance requested",
      held: "Delivery blocked",
      satisfied: "Prepayment condition met",
      unavailable: "Advance payment status unavailable",
      revision_changed: "Order changed. Delivery blocked.",
    },
    states: {
      unassigned: "Unassigned",
      assigned: "Assigned",
      reversed: "Reversed",
    },
    actions: {
      allocate: "Assign receipt",
      deallocate: "Remove assignment",
      reverse: "Reverse receipt",
    },
  },
};

const money = (value: string, locale: string) =>
  formatExactMoney(parseAmount(value, 2).toString(), "EUR", locale);
const field = (form: FormData, name: string) =>
  String(form.get(name) ?? "").trim();
const amount = (form: FormData, name: string) =>
  field(form, name).replace(",", ".");
const moneyPattern = "(?:0|[1-9][0-9]{0,11})(?:[.,][0-9]{1,2})?";
const uuidPattern =
  "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}";

export function OrderAdvancePanel({ advance }: { advance: Advance }) {
  const { locale } = useWorkspace();
  const labels = copy[locale];
  const { request, effective, available, status } = advance;
  return (
    <section
      className="work-stack min-w-0"
      aria-label={labels.title}
      data-testid="sales-order-advance"
    >
      <div>
        <Badge
          tone={
            status === "satisfied"
              ? "success"
              : status === "no_request"
                ? "neutral"
                : "warning"
          }
        >
          {labels.statuses[status]}
        </Badge>
      </div>
      {request && (
        <dl className="record-detail min-w-0">
          <div>
            <dt>{labels.required}</dt>
            <dd className="tabular-nums">{money(request.required, locale)}</dd>
          </div>
          {advance.canReadFinance && effective !== null && (
            <div>
              <dt>{labels.effective}</dt>
              <dd className="tabular-nums">{money(effective, locale)}</dd>
            </div>
          )}
          {advance.canReadFinance && available !== null && (
            <div>
              <dt>{labels.available}</dt>
              <dd className="tabular-nums">{money(available, locale)}</dd>
            </div>
          )}
          <div>
            <dt>{labels.profile}</dt>
            <dd>{request.profileVersion}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

export function OrderAdvanceFallback({ advance }: { advance: Advance }) {
  const { locale } = useWorkspace();
  return (
    <details
      className="work-stack min-w-0"
      data-testid="sales-order-advance-fallback"
    >
      <summary className="min-h-11 cursor-pointer py-2">
        {copy[locale].title}
      </summary>
      <OrderAdvancePanel advance={advance} />
    </details>
  );
}

async function submit(path: string, body: object, labels: (typeof copy)["en"]) {
  try {
    await post(path, body);
  } catch (error) {
    if (error instanceof ApiError) {
      if ([401, 403, 404].includes(error.status))
        throw new Error(labels.forbidden);
      if (error.status === 409) throw new Error(labels.conflict);
      if (error.status === 422 || error.status === 400)
        throw new Error(labels.invalid);
    }
    throw new Error(labels.saveFailed);
  }
}

export function OrderAdvanceActions({
  advance,
  orderId,
  orderVersion,
  onChanged,
}: {
  advance: Advance;
  orderId: string;
  orderVersion?: number;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const labels = copy[locale];
  const [dialog, setDialog] = useState<"request" | "finance" | null>(null);
  const mutation = useMutation(() => {
    setDialog(null);
    onChanged();
  });
  const request = advance.request;
  const canRequest = advance.canRequest && orderVersion !== undefined;
  const requestLabel = request ? labels.rerequest : labels.request;
  const closeRequest = () => {
    if (!mutation.pending) setDialog(null);
  };

  function requestAdvance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRequest) return;
    const required = amount(new FormData(event.currentTarget), "required");
    void mutation.run(() =>
      submit(
        `${financePath(project.id)}/sales/orders/${encodeURIComponent(orderId)}/advance-request`,
        { expectedVersion: orderVersion, required },
        labels,
      ),
    );
  }

  return (
    <>
      {canRequest && (
        <Button
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-9"
          onClick={() => {
            mutation.clear();
            setDialog("request");
          }}
        >
          {requestLabel}
        </Button>
      )}
      {request && advance.canReadFinance && (
        <Button
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-9"
          onClick={() => setDialog("finance")}
        >
          {labels.receipts}
        </Button>
      )}
      {dialog === "request" && canRequest && (
        <Modal title={requestLabel} onClose={closeRequest}>
          <form className="work-stack" onSubmit={requestAdvance}>
            <label>
              <span>{labels.amount}</span>
              <input
                className="input"
                name="required"
                inputMode="decimal"
                pattern={moneyPattern}
                defaultValue={request?.required}
                required
                disabled={mutation.pending}
              />
            </label>
            {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={mutation.pending}>
                {labels.confirmRequest}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={closeRequest}
                disabled={mutation.pending}
              >
                {labels.cancel}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {request && advance.canReadFinance && dialog === "finance" && (
        <AdvanceFinanceDialog
          key={request.id}
          request={request}
          previousRequests={advance.previousRequests ?? []}
          canWrite={advance.canWriteFinance}
          current={advance.status !== "revision_changed"}
          onClose={(changed) => {
            setDialog(null);
            if (changed) onChanged();
          }}
        />
      )}
    </>
  );
}

type ReceiptEditor =
  { kind: "record" } | { kind: ReceiptAction; receipt: Receipt };
type AdvanceRequestRevision = Pick<
  NonNullable<Advance["request"]>,
  "id" | "orderVersion"
>;

function AdvanceFinanceDialog({
  request,
  previousRequests,
  canWrite,
  current,
  onClose,
}: {
  request: AdvanceRequestRevision;
  previousRequests: AdvanceRequestRevision[];
  canWrite: boolean;
  current: boolean;
  onClose: (changed: boolean) => void;
}) {
  const { project, locale } = useWorkspace();
  const labels = copy[locale];
  const [selectedId, setSelectedId] = useState(request.id);
  const selection =
    previousRequests.find(({ id }) => id === selectedId) ?? request;
  const requestId = selection.id;
  const canAssign = current && requestId === request.id;
  const path = `${financePath(project.id)}/order-advances/${encodeURIComponent(requestId)}`;
  const receipts = useResource<FinanceAdvanceDetailView>(path);
  const changed = useRef(false);
  const intent = useRef<{ fingerprint: string; key: string } | null>(null);
  const [editor, setEditor] = useState<ReceiptEditor | null>(null);
  const editorHeading = useId();
  const mutation = useMutation(() => {
    changed.current = true;
    setEditor(null);
    receipts.refresh();
  });
  const loaded = receipts.path === path && !receipts.loading;
  const error = receipts.errorPath === path && receipts.error;
  const rows = loaded ? (receipts.data?.receipts ?? []) : [];
  const close = () => {
    if (!mutation.pending) onClose(changed.current);
  };

  function select(next: ReceiptEditor | null) {
    intent.current = null;
    mutation.clear();
    setEditor(next);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || !editor || !loaded) return;
    if (!canAssign && ["record", "allocate"].includes(editor.kind)) return;
    const form = new FormData(event.currentTarget);
    if (editor.kind === "record") {
      const existingJournalId = field(form, "existingJournalId");
      void mutation.run(() =>
        submit(
          `${path}/receipts`,
          {
            sourceReference: field(form, "sourceReference"),
            valueDate: field(form, "valueDate"),
            amount: amount(form, "amount"),
            currency: "EUR",
            ...(existingJournalId && { existingJournalId }),
          },
          labels,
        ),
      );
      return;
    }
    const body = {
      kind: editor.kind,
      ...(editor.kind === "reverse" && {
        valueDate: field(form, "valueDate"),
        reversalReference: field(form, "reversalReference"),
      }),
    };
    const fingerprint = JSON.stringify(body);
    if (intent.current?.fingerprint !== fingerprint) {
      intent.current = { fingerprint, key: crypto.randomUUID() };
    }
    const requestKey = intent.current.key;
    void mutation.run(() =>
      submit(
        `${path}/receipts/${encodeURIComponent(editor.receipt.id)}/actions`,
        { ...body, requestKey },
        labels,
      ),
    );
  }

  return (
    <Modal title={labels.receipts} wide onClose={close}>
      <div className="work-stack">
        {previousRequests.length > 0 && (
          <label>
            <span>{labels.receiptRevision}</span>
            <select
              className="input"
              value={requestId}
              disabled={mutation.pending}
              onChange={(event) => {
                select(null);
                setSelectedId(event.currentTarget.value);
              }}
            >
              <option value={request.id}>
                {labels.revisionLabel(request.orderVersion, current)}
              </option>
              {previousRequests.map(({ id, orderVersion }) => (
                <option key={id} value={id}>
                  {labels.revisionLabel(orderVersion, false)}
                </option>
              ))}
            </select>
          </label>
        )}
        {canWrite && !canAssign && <p>{labels.priorRequest}</p>}
        {error ? (
          <Alert kind="error">
            <p>
              {[401, 403, 404].includes(error.status)
                ? labels.forbidden
                : labels.loadFailed}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={receipts.refresh}
            >
              {labels.retry}
            </Button>
          </Alert>
        ) : !loaded ? (
          <Loading label={labels.loading} />
        ) : canWrite && editor ? (
          <form
            className="work-stack"
            aria-labelledby={editorHeading}
            onSubmit={save}
          >
            <h3 id={editorHeading} className="font-semibold">
              {editor.kind === "record"
                ? labels.record
                : labels.actions[editor.kind]}
            </h3>
            {editor.kind === "record" ? (
              <>
                <label>
                  <span>{labels.reference}</span>
                  <input
                    name="sourceReference"
                    className="input"
                    required
                    maxLength={128}
                    disabled={mutation.pending}
                  />
                </label>
                <label>
                  <span>{labels.valueDate}</span>
                  <input
                    name="valueDate"
                    type="date"
                    className="input"
                    required
                    disabled={mutation.pending}
                  />
                </label>
                <label>
                  <span>{labels.amount}</span>
                  <input
                    name="amount"
                    className="input"
                    inputMode="decimal"
                    pattern={moneyPattern}
                    required
                    disabled={mutation.pending}
                  />
                </label>
                <label>
                  <span>{labels.journal}</span>
                  <input
                    name="existingJournalId"
                    className="input"
                    pattern={uuidPattern}
                    disabled={mutation.pending}
                  />
                </label>
              </>
            ) : (
              <>
                <p className="[overflow-wrap:anywhere]">
                  {editor.receipt.sourceReference} ·{" "}
                  {money(editor.receipt.amount, locale)}
                </p>
                {editor.kind === "reverse" && (
                  <>
                    <label>
                      <span>{labels.valueDate}</span>
                      <input
                        name="valueDate"
                        type="date"
                        className="input"
                        required
                        disabled={mutation.pending}
                      />
                    </label>
                    <label>
                      <span>{labels.reversalReference}</span>
                      <input
                        name="reversalReference"
                        className="input"
                        maxLength={128}
                        required
                        disabled={mutation.pending}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={mutation.pending}>
                {editor.kind === "record"
                  ? labels.record
                  : labels.actions[editor.kind]}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => select(null)}
              >
                {labels.back}
              </Button>
            </div>
          </form>
        ) : (
          <>
            {rows.length ? (
              <ul
                className="settings-rows"
                data-testid="sales-advance-receipts"
              >
                {rows.map((receipt) => (
                  <li key={receipt.id} className="work-stack min-w-0 py-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <strong className="[overflow-wrap:anywhere]">
                        {receipt.sourceReference}
                      </strong>
                      <Badge>{labels.states[receipt.state]}</Badge>
                    </div>
                    <dl className="record-detail min-w-0">
                      <div>
                        <dt>{labels.valueDate}</dt>
                        <dd>
                          <time dateTime={receipt.valueDate}>
                            {receipt.valueDate}
                          </time>
                        </dd>
                      </div>
                      <div>
                        <dt>{labels.amount}</dt>
                        <dd className="tabular-nums">
                          {money(receipt.amount, locale)}
                        </dd>
                      </div>
                      <div>
                        <dt>{labels.net}</dt>
                        <dd className="tabular-nums">
                          {money(receipt.net, locale)}
                        </dd>
                      </div>
                      <div>
                        <dt>{labels.tax}</dt>
                        <dd className="tabular-nums">
                          {money(receipt.tax, locale)}
                        </dd>
                      </div>
                    </dl>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <a
                        className="text-link [overflow-wrap:anywhere]"
                        href={`/api${path}/receipts/${encodeURIComponent(receipt.id)}/pdf`}
                      >
                        {labels.pdf} {receipt.documentNumber}
                      </a>
                      {canWrite &&
                        receipt.state !== "reversed" &&
                        (receipt.requestId === requestId ||
                          receipt.state === "unassigned") && (
                          <>
                            {(receipt.state === "assigned" || canAssign) && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  select({
                                    kind:
                                      receipt.state === "assigned"
                                        ? "deallocate"
                                        : "allocate",
                                    receipt,
                                  })
                                }
                              >
                                {receipt.state === "assigned"
                                  ? labels.actions.deallocate
                                  : labels.actions.allocate}
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                select({ kind: "reverse", receipt })
                              }
                            >
                              {labels.actions.reverse}
                            </Button>
                          </>
                        )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{labels.empty}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {canWrite && canAssign && (
                <Button
                  type="button"
                  onClick={() => select({ kind: "record" })}
                >
                  {labels.record}
                </Button>
              )}
              <Button type="button" variant="outline" onClick={close}>
                {labels.close}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
