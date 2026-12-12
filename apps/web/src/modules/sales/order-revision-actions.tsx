"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import {
  salesOrderRevisionInput,
  type SalesOrderRevision,
  type SalesOrderRevisionInput,
  type SalesOrderRevisionPreview,
} from "../../../../../packages/schemas/src/sales-order-revision";
import { financePath } from "./api";
import { OrderRevisionComparison } from "./order-revision-details";
import { PaymentConditionChoice } from "./payment-condition-choice";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  parsePositionQuantity,
} from "./sales-position-values";

type Kind = SalesOrderRevisionInput["kind"];
type Localize = (de: string, en: string) => string;
type LineDraft = {
  key: number;
  lineId: string;
  quantity: string;
  unitNet: string;
};
type Reviewed = {
  input: SalesOrderRevisionInput;
  preview: SalesOrderRevisionPreview;
  externalKey: string;
};
type Conditions = {
  method?: string;
  term?: string;
  deliveryTerms?: string;
};
type Busy = "preview" | "approve" | "reload";
type ActionError = {
  message: string;
  stale?: boolean;
  retry?: boolean;
};

function label(kind: Kind, L: Localize) {
  return kind === "amendment"
    ? L("Auftrag ändern", "Amend order")
    : L("Teilstorno", "Partial cancellation");
}

function actionError(error: unknown, stage: Busy, L: Localize): ActionError {
  const unknownOutcome =
    !(error instanceof ApiError) || !error.status || error.status >= 500;
  if (stage === "approve" && unknownOutcome)
    return {
      message: L(
        "Das Ergebnis ist noch unklar. Wiederhole dieselbe Freigabe, um ihren Status zu klären.",
        "The result is uncertain. Retry the same approval to confirm its status.",
      ),
      retry: true,
    };
  const code = error instanceof ApiError ? error.code : "";
  if (code === "ORDER_VERSION_CONFLICT" || code === "ORDER_REVISION_CONFLICT")
    return {
      message: L(
        "Der Auftrag wurde zwischenzeitlich geändert. Lade die aktuelle Fassung und prüfe eine neue Vorschau.",
        "The order changed in the meantime. Reload it and review a new preview.",
      ),
      stale: true,
    };
  switch (code) {
    case "ORDER_REVISION_APPROVAL_CHANGED":
    case "ORDER_RELEASE_APPROVAL_CHANGED":
      return {
        message: L(
          "Die Daten der Vorschau haben sich geändert. Lade den Auftrag und prüfe eine neue Vorschau.",
          "The preview details changed. Reload the order and review a new preview.",
        ),
        stale: true,
      };
    case "ORDER_CANCELLATION_EXCEEDS_OUTSTANDING":
    case "SET_CANCELLATION_EXCEEDS_OUTSTANDING":
      return {
        message: L(
          "Die Stornomenge überschreitet die offene Menge.",
          "The quantity to cancel exceeds the outstanding quantity.",
        ),
        stale: stage === "approve",
      };
    case "ORDER_CHANGE_PRICE_DELIVERED":
      return {
        message: L(
          "Dieser Preis gehört zu einer bereits gelieferten oder abgerechneten Position.",
          "This price belongs to a delivered or invoiced line item.",
        ),
        stale: stage === "approve",
      };
    case "ORDER_CHANGE_QUANTITY_COMMITTED":
      return {
        message: L(
          "Die neue Menge muss die gebuchten Mengen berücksichtigen.",
          "The new quantity must account for posted quantities.",
        ),
        stale: stage === "approve",
      };
    case "ORDER_REVISION_NO_CHANGE":
      return {
        message: L(
          "Die Eingaben ergeben keine Änderung am Auftrag.",
          "The entered values do not change the order.",
        ),
      };
    case "ORDER_REVISION_NOT_AVAILABLE":
    case "ORDER_REVISION_CLOSED":
      return {
        message: L(
          "Der Auftrag hat keine änderbaren offenen Positionen mehr.",
          "The order no longer has outstanding line items that can be changed.",
        ),
        stale: true,
      };
    case "ORDER_TEXT_PDF_UNSUPPORTED":
      return {
        message: L(
          "Die Belegtexte enthalten Zeichen, die im PDF nicht dargestellt werden können.",
          "Some document text cannot be rendered in the PDF.",
        ),
      };
    case "FORBIDDEN":
    case "MODULE_DISABLED":
    case "NOT_FOUND":
      return {
        message: L(
          "Du hast keinen Zugriff mehr auf diese Aktion.",
          "You no longer have permission for this action.",
        ),
      };
    default:
      return {
        message:
          stage === "preview"
            ? L(
                "Die Änderung konnte nicht geprüft werden. Prüfe Mengen und Konditionen.",
                "Could not preview the revision. Check the quantities and terms.",
              )
            : stage === "reload"
              ? L(
                  "Der Auftrag konnte nicht geladen werden.",
                  "Could not reload the order.",
                )
              : L(
                  "Die Revision konnte nicht freigegeben werden. Prüfe die Änderung erneut.",
                  "Could not approve the revision. Review the change again.",
                ),
      };
  }
}

function blankLine(key: number): LineDraft {
  return { key, lineId: "", quantity: "", unitNet: "" };
}

function requestFor({
  kind,
  expectedVersion,
  reason,
  lines,
  conditions,
}: {
  kind: Kind;
  expectedVersion: number;
  reason: string;
  lines: LineDraft[];
  conditions: Conditions;
}) {
  const change = {
    expectedVersion,
    reason: reason.trim(),
    kind,
  };
  if (kind === "cancellation")
    return salesOrderRevisionInput.safeParse({
      ...change,
      lines: lines.map(({ lineId, quantity }) => ({
        lineId,
        quantity: parsePositionQuantity(quantity),
      })),
    });
  const selected = lines
    .filter(({ lineId, quantity, unitNet }) => lineId || quantity || unitNet)
    .map(({ lineId, quantity, unitNet }) => ({
      lineId,
      ...(quantity.trim() && { openQuantity: parsePositionQuantity(quantity) }),
      ...(unitNet.trim() && { unitNet: unitNet.trim().replace(",", ".") }),
    }));
  const invalidQuantity = lines.some(
    ({ quantity }) =>
      quantity.trim() && parsePositionQuantity(quantity) === undefined,
  );
  if (invalidQuantity || (!selected.length && !Object.keys(conditions).length))
    return;
  return salesOrderRevisionInput.safeParse({
    ...change,
    lines: selected,
    ...(conditions.method !== undefined && {
      paymentMethodId: conditions.method || null,
    }),
    ...(conditions.term !== undefined && {
      paymentTermId: conditions.term || null,
    }),
    ...(conditions.deliveryTerms !== undefined && {
      deliveryTerms: conditions.deliveryTerms.trim() || null,
    }),
  });
}

export function OrderRevisionActions({
  record,
  canWrite,
  onChange,
}: {
  record: SalesRecord;
  canWrite: boolean;
  onChange: () => void;
}) {
  const { locale } = useWorkspace();
  const [dialog, setDialog] = useState<Kind | null>(null);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  if (!canWrite || !record.orderChangeAvailable || !record.orderVersion)
    return null;
  return (
    <div className="flex min-w-0 flex-wrap gap-2">
      {(["amendment", "cancellation"] as const).map((kind) => (
        <Button
          className="min-h-11 sm:min-h-9"
          key={kind}
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setDialog(kind)}
        >
          {label(kind, L)}
        </Button>
      ))}
      {dialog && (
        <OrderRevisionDialog
          kind={dialog}
          initialRecord={record}
          initialVersion={record.orderVersion}
          onClose={() => setDialog(null)}
          onChange={onChange}
        />
      )}
    </div>
  );
}

function OrderRevisionDialog({
  kind,
  initialRecord,
  initialVersion,
  onClose,
  onChange,
}: {
  kind: Kind;
  initialRecord: SalesRecord;
  initialVersion: number;
  onClose: () => void;
  onChange: () => void;
}) {
  const { locale, project } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [record, setRecord] = useState(initialRecord);
  const [version, setVersion] = useState(initialVersion);
  const [lines, setLines] = useState([blankLine(0)]);
  const [conditions, setConditions] = useState<Conditions>({});
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState<Reviewed>();
  const [busy, setBusy] = useState<Busy>();
  const [error, setError] = useState<ActionError>();
  const held = useRef(false);
  const nextRow = useRef(1);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const eligible = record.lines.filter(
    ({ id, outstanding }) => id && hasSalesQuantity(outstanding),
  );
  const isAmendment = kind === "amendment";
  const base = `${financePath(project.id)}/sales/orders/${record.id}/revisions`;
  const reasonId = useId();

  useEffect(() => {
    if (reviewed) reviewHeading.current?.focus();
  }, [reviewed]);

  function updateLine(key: number, patch: Partial<LineDraft>) {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  }

  async function perform(stage: Busy, work: () => Promise<void>) {
    if (held.current) return;
    held.current = true;
    setBusy(stage);
    setError(undefined);
    try {
      await work();
    } catch (failure) {
      const problem = actionError(failure, stage, L);
      if (stage === "reload") problem.stale = true;
      if (stage === "approve" && !problem.retry) setReviewed(undefined);
      setError(problem);
    } finally {
      held.current = false;
      setBusy(undefined);
    }
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (held.current || error?.stale || reviewed) return;
    const parsed = requestFor({
      kind,
      expectedVersion: version,
      reason,
      lines,
      conditions,
    });
    if (!parsed?.success) {
      setError({
        message: L(
          "Gib einen Grund und gültige Änderungen zur Prüfung ein.",
          "Enter a reason and valid changes to preview.",
        ),
      });
      return;
    }
    void perform("preview", async () => {
      const result = await post<SalesOrderRevisionPreview>(
        `${base}/preview`,
        parsed.data,
      );
      setReviewed({
        input: parsed.data,
        preview: result,
        externalKey: crypto.randomUUID(),
      });
    });
  }

  function approve() {
    if (!reviewed) return;
    void perform("approve", async () => {
      await post<SalesOrderRevision>(base, {
        ...reviewed.input,
        approvalHash: reviewed.preview.approvalHash,
        externalKey: reviewed.externalKey,
        confirmed: true,
      });
      onClose();
      onChange();
    });
  }

  function reload() {
    void perform("reload", async () => {
      const current = await api<SalesRecord>(
        `${financePath(project.id)}/sales/records/order/${record.id}`,
      );
      if (!current.orderChangeAvailable || !current.orderVersion) {
        onClose();
        onChange();
        return;
      }
      setVersion(current.orderVersion);
      setRecord(current);
    });
  }

  function close() {
    if (held.current) return;
    onClose();
    if (error?.retry || error?.stale) onChange();
  }

  return (
    <Modal title={label(kind, L)} onClose={close} wide>
      <form
        className="work-stack min-w-0"
        onSubmit={preview}
        aria-busy={Boolean(busy)}
      >
        <p className="min-w-0 [overflow-wrap:anywhere]">
          {record.reference} · Revision {record.release?.revision}
        </p>
        {error && (
          <Alert kind="error">
            <p>{error.message}</p>
            {error.stale && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={reload}
              >
                {L("Auftrag neu laden", "Reload order")}
              </Button>
            )}
          </Alert>
        )}
        {reviewed ? (
          <section
            className="work-stack min-w-0"
            data-testid="sales-order-revision-preview"
          >
            <h3 ref={reviewHeading} tabIndex={-1} className="font-semibold">
              {L("Vorschau", "Preview")} · Revision {reviewed.preview.revision}
            </h3>
            <p>
              {L(
                "Die neue Revision erfordert eine Freigabe. Frühere Bestätigungen bleiben im Belegarchiv.",
                "The new revision requires approval. Earlier confirmations remain in the document archive.",
              )}
            </p>
            <p className="[overflow-wrap:anywhere]">
              {reviewed.preview.reason}
            </p>
            <OrderRevisionComparison
              change={reviewed.preview}
              locale={locale}
            />
            <div className="flex flex-wrap gap-2">
              {!error?.retry && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    setReviewed(undefined);
                    setError(undefined);
                  }}
                >
                  {L("Eingaben bearbeiten", "Edit changes")}
                </Button>
              )}
              <Button type="button" disabled={Boolean(busy)} onClick={approve}>
                {busy === "approve"
                  ? L("Wird freigegeben …", "Approving…")
                  : error?.retry
                    ? L("Freigabe erneut senden", "Retry approval")
                    : L("Revision freigeben", "Approve revision")}
              </Button>
            </div>
          </section>
        ) : (
          <fieldset className="work-stack min-w-0" disabled={Boolean(busy)}>
            <label htmlFor={reasonId}>
              {L("Änderungsgrund", "Change reason")}
            </label>
            <Input
              id={reasonId}
              autoFocus
              maxLength={500}
              required
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
            />
            {lines.map((line, index) => {
              const selected = eligible.find(({ id }) => id === line.lineId);
              const choices = eligible.filter(
                ({ id }) =>
                  id === line.lineId ||
                  !lines.some((other) => other.lineId === id),
              );
              const retainedSelection =
                line.lineId && !choices.some(({ id }) => id === line.lineId);
              const unit = selected?.unitSnapshot?.unitCode ?? selected?.unit;
              return (
                <fieldset key={line.key} className="panel work-stack min-w-0">
                  <legend>
                    {L("Position", "Line")} {index + 1}
                  </legend>
                  <label>
                    {L("Auftragsposition", "Line item")}
                    <select
                      className="input min-w-0"
                      value={line.lineId}
                      required={!isAmendment}
                      onChange={(event) =>
                        updateLine(line.key, {
                          lineId: event.currentTarget.value,
                          quantity: "",
                          unitNet: "",
                        })
                      }
                    >
                      <option value="">{L("Auswählen", "Choose")}</option>
                      {retainedSelection && (
                        <option value={line.lineId} disabled>
                          {L(
                            "Position nicht mehr offen",
                            "Line item no longer open",
                          )}
                        </option>
                      )}
                      {choices.map(
                        ({ id, position, articleName, description }) => (
                          <option key={id} value={id}>
                            {position ? `${position}. ` : ""}
                            {articleName ?? description}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  {selected?.outstanding !== undefined && (
                    <p className="field-hint">
                      {L("Aktuell offen", "Currently outstanding")}{" "}
                      {displaySalesQuantity(selected.outstanding, locale)}
                      {unit && ` ${unit}`}
                    </p>
                  )}
                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    <label className="min-w-0">
                      {isAmendment
                        ? L("Offene Menge", "Open quantity")
                        : L("Stornomenge", "Quantity to cancel")}
                      <Input
                        inputMode="decimal"
                        disabled={!selected}
                        required={!isAmendment && Boolean(selected)}
                        maxLength={14}
                        value={line.quantity}
                        onChange={(event) =>
                          updateLine(line.key, {
                            quantity: event.currentTarget.value,
                          })
                        }
                      />
                    </label>
                    {isAmendment && (
                      <label className="min-w-0">
                        {L("Nettostückpreis", "Net unit price")}
                        <Input
                          inputMode="decimal"
                          disabled={
                            !selected || hasSalesQuantity(selected.delivered)
                          }
                          placeholder={selected?.unitNet}
                          maxLength={21}
                          value={line.unitNet}
                          onChange={(event) =>
                            updateLine(line.key, {
                              unitNet: event.currentTarget.value,
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                  {(lines.length > 1 || line.lineId) && (
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setLines((current) =>
                            current.length === 1
                              ? [blankLine(line.key)]
                              : current.filter(({ key }) => key !== line.key),
                          )
                        }
                      >
                        {L("Position entfernen", "Remove line")}
                      </Button>
                    </div>
                  )}
                </fieldset>
              );
            })}
            {lines.length < eligible.length &&
              lines.every(({ lineId }) => lineId) && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const key = nextRow.current++;
                      setLines((current) => [...current, blankLine(key)]);
                    }}
                  >
                    {L("Position hinzufügen", "Add line")}
                  </Button>
                </div>
              )}
            {isAmendment && (
              <RevisionConditions
                projectId={project.id}
                value={conditions}
                onChange={setConditions}
                L={L}
              />
            )}
            <div>
              <Button type="submit" disabled={Boolean(error?.stale)}>
                {busy === "preview"
                  ? L("Vorschau wird geladen …", "Loading preview…")
                  : L("Vorschau prüfen", "Preview revision")}
              </Button>
            </div>
          </fieldset>
        )}
      </form>
    </Modal>
  );
}

function RevisionConditions({
  projectId,
  value,
  onChange,
  L,
}: {
  projectId: string;
  value: Conditions;
  onChange: (value: Conditions) => void;
  L: Localize;
}) {
  function toggle(key: keyof Conditions, enabled: boolean) {
    const next = { ...value };
    if (enabled) next[key] = "";
    else delete next[key];
    onChange(next);
  }
  return (
    <fieldset className="panel work-stack min-w-0">
      <legend>{L("Konditionen", "Terms")}</legend>
      {(["method", "term"] as const).map((kind) => {
        const name =
          kind === "method"
            ? L("Zahlungsart", "Payment method")
            : L("Zahlungsziel", "Payment term");
        return (
          <div className="work-stack" key={kind}>
            <label className="field-check">
              <input
                type="checkbox"
                checked={value[kind] !== undefined}
                onChange={(event) => toggle(kind, event.currentTarget.checked)}
              />
              <span>
                {kind === "method"
                  ? L("Zahlungsart ändern", "Change payment method")
                  : L("Zahlungsziel ändern", "Change payment term")}
              </span>
            </label>
            {value[kind] !== undefined && (
              <PaymentConditionChoice
                projectId={projectId}
                kind={kind}
                label={name}
                value={value[kind]}
                change={(id) => onChange({ ...value, [kind]: id })}
                L={L}
              />
            )}
          </div>
        );
      })}
      <label className="field-check">
        <input
          type="checkbox"
          checked={value.deliveryTerms !== undefined}
          onChange={(event) =>
            toggle("deliveryTerms", event.currentTarget.checked)
          }
        />
        <span>{L("Lieferbedingungen ändern", "Change delivery terms")}</span>
      </label>
      {value.deliveryTerms !== undefined && (
        <label>
          {L("Lieferbedingungen", "Delivery terms")}
          <Input
            value={value.deliveryTerms}
            maxLength={500}
            onChange={(event) =>
              onChange({ ...value, deliveryTerms: event.currentTarget.value })
            }
          />
        </label>
      )}
    </fieldset>
  );
}
