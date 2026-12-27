"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Input } from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import type {
  ShipmentWorkflowBatch,
  ShipmentWorkflowBatchAction,
  ShipmentWorkflowBatchEntry,
  ShipmentWorkflowBatchExecuteInput,
  ShipmentWorkflowBatchPreview,
  ShipmentWorkflowBatchPreviewInput,
} from "../../../../../packages/schemas/src/logistics-shipment-batch";
import type { ShipmentWorkflowParcel } from "../../../../../packages/schemas/src/logistics-shipment-workflow";
import {
  shipmentWorkflowLabelHref,
  ShipmentWorkflowLabelDialog,
} from "./shipment-workflow-label";
import { workflowIssue, type LocalizeShipment } from "./shipment-workflow-text";

const names = {
  book: ["Testetiketten buchen", "Book test labels"],
  print: ["Etiketten zum Drucken laden", "Load labels for printing"],
  handover: ["Übergaben bestätigen", "Confirm handovers"],
} as const satisfies Record<
  ShipmentWorkflowBatchAction,
  readonly [string, string]
>;

const resultNames = {
  ready: ["Bereit", "Ready"],
  processing: ["In Bearbeitung", "Processing"],
  succeeded: ["Erfolgreich", "Succeeded"],
  skipped: ["Übersprungen", "Skipped"],
  failed: ["Fehlgeschlagen", "Failed"],
  unknown: ["Ausgang unklar", "Outcome unknown"],
} as const satisfies Record<
  ShipmentWorkflowBatchEntry["status"],
  readonly [string, string]
>;

function localize(L: LocalizeShipment, pair: readonly [string, string]) {
  return L(pair[0], pair[1]);
}

function BatchEntries({
  entries,
  shippingBase,
  print,
  L,
}: {
  entries: readonly ShipmentWorkflowBatchEntry[];
  shippingBase: string;
  print: boolean;
  L: LocalizeShipment;
}) {
  const [label, setLabel] = useState<string>();
  const [printing, setPrinting] = useState(false);
  const [printIssue, setPrintIssue] = useState("");
  const [printFailures, setPrintFailures] = useState<readonly string[]>([]);
  const printRequest = useRef<AbortController | null>(null);
  useEffect(() => () => printRequest.current?.abort(), []);
  const hasPrintable =
    print &&
    entries.some(
      ({ status, labelFileId }) => status === "succeeded" && labelFileId,
    );

  async function printAll() {
    if (printRequest.current) return;
    const request = new AbortController();
    printRequest.current = request;
    setPrinting(true);
    setPrintIssue("");
    setPrintFailures([]);
    try {
      const { printShipmentBatch } = await import("./shipment-workflow-print");
      const outcome = await printShipmentBatch(
        shippingBase,
        entries,
        L("Versandetiketten", "Shipping labels"),
        request.signal,
      );
      if (!request.signal.aborted) setPrintFailures(outcome.failed);
    } catch {
      if (!request.signal.aborted) {
        setPrintIssue(
          L(
            "Der Browser konnte den Stapeldruck nicht öffnen. Die einzelnen Originaletiketten stehen unten bereit.",
            "The browser could not open batch printing. The individual original labels are available below.",
          ),
        );
      }
    } finally {
      if (!request.signal.aborted) setPrinting(false);
      printRequest.current = null;
    }
  }

  return (
    <>
      {hasPrintable && (
        <Button
          type="button"
          size="sm"
          onClick={() => void printAll()}
          disabled={printing}
        >
          {printing
            ? L("Druck wird vorbereitet …", "Preparing print…")
            : L(
                "Alle freigegebenen Etiketten drucken",
                "Print all approved labels",
              )}
        </Button>
      )}
      {printIssue && <Alert kind="error">{printIssue}</Alert>}
      <ul className="space-y-ods-8">
        {entries.map((entry) => {
          const href =
            print && entry.status === "succeeded" && entry.labelFileId
              ? shipmentWorkflowLabelHref(
                  shippingBase,
                  entry.shipmentId,
                  entry.labelFileId,
                )
              : null;
          return (
            <li
              key={entry.shipmentId}
              className="work-stack min-w-0 rounded-ods-control border p-ods-8 text-ods-body"
            >
              <div className="flex flex-wrap items-center gap-ods-8">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {entry.shipmentId}
                </span>
                <Badge
                  tone={
                    entry.status === "succeeded"
                      ? "success"
                      : entry.status === "failed" || entry.status === "unknown"
                        ? "warning"
                        : undefined
                  }
                >
                  {localize(L, resultNames[entry.status])}
                </Badge>
              </div>
              {entry.code && <p>{workflowIssue(entry.code, L)}</p>}
              {printFailures.includes(entry.shipmentId) && (
                <Alert kind="warning">
                  {L(
                    "Für den Stapeldruck konnte dieses Etikett nicht vorbereitet werden.",
                    "This label could not be prepared for batch printing.",
                  )}
                </Alert>
              )}
              {href && (
                <div className="flex flex-wrap gap-ods-8">
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => setLabel(href)}
                  >
                    {L("Paketetikett drucken", "Print parcel label")}
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a href={href} download>
                      {L("Etikett herunterladen", "Download label")}
                    </a>
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {label && (
        <ShipmentWorkflowLabelDialog
          key={label}
          href={label}
          print
          close={() => setLabel(undefined)}
        />
      )}
    </>
  );
}

export function ShipmentWorkflowBatchPanel({
  shippingBase,
  scopeKey,
  selected,
  deselect,
  onChanged,
  onBusy,
  L,
}: {
  shippingBase: string;
  scopeKey: string;
  selected: ShipmentWorkflowParcel[];
  deselect: () => void;
  onChanged: () => void;
  onBusy: (busy: boolean) => void;
  L: LocalizeShipment;
}) {
  const base = shippingBase + "/workflow/batches";
  const storageKey = "orbit-shipment-batch:" + scopeKey;
  const [tracking, setTracking] = useState<Record<string, string>>({});
  const [preparation, setPreparation] = useState<{
    input: ShipmentWorkflowBatchPreviewInput;
    preview: ShipmentWorkflowBatchPreview;
  }>();
  const [showTracking, setShowTracking] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [result, setResult] = useState<ShipmentWorkflowBatch>();
  const [pendingId, setPendingId] = useState<string>();
  const [canDismiss, setCanDismiss] = useState(false);
  const attempt = useRef<ShipmentWorkflowBatchExecuteInput | undefined>(
    undefined,
  );
  const pendingRequest = useRef(false);

  useEffect(() => {
    let previous: string | null = null;
    try {
      previous = sessionStorage.getItem(storageKey);
    } catch {
      return;
    }
    if (!previous) return;
    setPendingId(previous);
    let active = true;
    const controller = new AbortController();
    api<ShipmentWorkflowBatch>(base + "/" + previous, {
      signal: controller.signal,
    }).then(
      (latest) => {
        if (active) setResult(latest);
      },
      (error: unknown) => {
        if (active)
          setCanDismiss(error instanceof ApiError && error.status === 404);
      },
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [base, storageKey]);

  function remember(id?: string) {
    setPendingId(id);
    setCanDismiss(false);
    try {
      if (id) sessionStorage.setItem(storageKey, id);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The workflow still keeps the request identity in memory.
    }
  }

  async function run(task: () => Promise<void>) {
    if (pendingRequest.current) return;
    pendingRequest.current = true;
    setBusy(true);
    onBusy(true);
    setIssue("");
    try {
      await task();
    } catch (error) {
      setIssue(
        error instanceof ApiError
          ? (workflowIssue(error.code, L) ??
              L("Stapelaktion fehlgeschlagen.", "Batch action failed."))
          : L(
              "Verbindung unterbrochen. Prüfe den Stapelstatus.",
              "Connection interrupted. Check the batch status.",
            ),
      );
    } finally {
      pendingRequest.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  async function execute(input: ShipmentWorkflowBatchExecuteInput) {
    remember(input.id);
    attempt.current = input;
    try {
      setResult(await post<ShipmentWorkflowBatch>(base, input));
      setPreparation(undefined);
      setConfirmation(false);
      setShowTracking(false);
      setTracking({});
      attempt.current = undefined;
      deselect();
      if (input.action !== "print") onChanged();
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "SHIPMENT_BATCH_PREVIEW_CHANGED"
      ) {
        setPreparation(undefined);
        remember();
        attempt.current = undefined;
        onChanged();
      }
      throw error;
    }
  }

  async function preview(action: ShipmentWorkflowBatchAction) {
    setPreparation(undefined);
    setConfirmation(false);
    const input: ShipmentWorkflowBatchPreviewInput = {
      action,
      entries: selected.map((parcel) => ({
        shipmentId: parcel.id,
        version: parcel.version,
        trackingNumber:
          action === "handover" && parcel.method?.type !== "pickup"
            ? tracking[parcel.id]?.trim() || undefined
            : undefined,
      })),
    };
    const plan = await post<ShipmentWorkflowBatchPreview>(
      base + "/preview",
      input,
    );
    if (
      action === "print" &&
      plan.entries.some(({ status }) => status === "ready")
    ) {
      await execute({
        ...input,
        id: crypto.randomUUID(),
        approvalHash: plan.approvalHash,
        confirmed: true,
      });
    } else {
      setPreparation({ input, preview: plan });
    }
  }

  async function readResult(id: string) {
    try {
      const current = await api<ShipmentWorkflowBatch>(base + "/" + id);
      setResult(current);
      setCanDismiss(false);
      setPreparation(undefined);
      attempt.current = undefined;
      deselect();
      if (current.action !== "print") onChanged();
    } catch (error) {
      setCanDismiss(error instanceof ApiError && error.status === 404);
      throw error;
    }
  }

  function dismissResult() {
    setResult(undefined);
    setIssue("");
    attempt.current = undefined;
    remember();
  }

  const fingerprint = selected
    .map(({ id, version }) => id + ":" + version)
    .join(",");
  const approvedFingerprint = preparation?.input.entries
    .map(({ shipmentId, version }) => shipmentId + ":" + version)
    .join(",");
  const plan = approvedFingerprint === fingerprint ? preparation : undefined;
  const unfinished = result?.entries.some(
    ({ status }) =>
      status === "ready" || status === "processing" || status === "unknown",
  );
  const lockNew = Boolean(pendingId);
  if (!selected.length && !pendingId && !issue) return null;

  return (
    <section
      className="work-stack min-w-0 rounded-ods-panel border p-ods-12 orbit-shipment-parcel-wide:p-ods-16"
      aria-label={L("Stapelverarbeitung", "Batch processing")}
    >
      {issue && <Alert kind="error">{issue}</Alert>}
      {!lockNew && selected.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-ods-8">
            <Badge>
              {L(
                `${selected.length} Pakete ausgewählt`,
                `${selected.length} parcels selected`,
              )}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={deselect}
              disabled={busy}
            >
              {L("Auswahl aufheben", "Clear selection")}
            </Button>
          </div>
          <div className="flex flex-wrap gap-ods-8">
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => void run(() => preview("book"))}
            >
              {L(...names.book)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => void run(() => preview("print"))}
            >
              {L(...names.print)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              aria-expanded={showTracking}
              onClick={() => {
                setPreparation(undefined);
                setShowTracking(!showTracking);
              }}
            >
              {L("Übergaben vorbereiten", "Prepare handovers")}
            </Button>
          </div>
          {showTracking && (
            <form
              className="work-stack min-w-0"
              aria-label={L(
                "Stapelübergaben vorbereiten",
                "Prepare batch handovers",
              )}
              onSubmit={(event) => {
                event.preventDefault();
                void run(() => preview("handover"));
              }}
            >
              {selected
                .filter(
                  (parcel) =>
                    parcel.canHandover &&
                    parcel.method?.type !== "pickup" &&
                    !parcel.trackingNumber,
                )
                .map((parcel) => (
                  <label
                    key={parcel.id}
                    className="min-w-0 [overflow-wrap:anywhere]"
                  >
                    {L("Sendungsnummer", "Tracking number")} · {parcel.id}
                    <Input
                      value={tracking[parcel.id] ?? ""}
                      disabled={busy}
                      maxLength={120}
                      pattern="[A-Za-z0-9][A-Za-z0-9 ._\\-]*"
                      onChange={(event) => {
                        setPreparation(undefined);
                        setTracking({
                          ...tracking,
                          [parcel.id]: event.currentTarget.value,
                        });
                      }}
                    />
                  </label>
                ))}
              <Button size="sm" variant="outline" type="submit" disabled={busy}>
                {L("Übergaben prüfen", "Check handovers")}
              </Button>
            </form>
          )}
          {plan && (
            <>
              <h4 className="[font-weight:var(--ods-weight-semibold)]">
                {localize(L, names[plan.input.action])} ·{" "}
                {L("Vorschau", "Preview")}
              </h4>
              <BatchEntries
                entries={plan.preview.entries}
                shippingBase={shippingBase}
                print={false}
                L={L}
              />
              {plan.preview.entries.some(
                ({ status }) => status === "ready",
              ) && (
                <form
                  className="work-stack"
                  aria-label={L(
                    "Stapelaktion bestätigen",
                    "Confirm batch action",
                  )}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!confirmation) return;
                    void run(() =>
                      execute({
                        ...plan.input,
                        id: crypto.randomUUID(),
                        approvalHash: plan.preview.approvalHash,
                        confirmed: true,
                      }),
                    );
                  }}
                >
                  <label className="support-check">
                    <input
                      type="checkbox"
                      checked={confirmation}
                      required
                      disabled={busy}
                      onChange={(event) =>
                        setConfirmation(event.currentTarget.checked)
                      }
                    />
                    {plan.input.action === "handover"
                      ? L(
                          "Die bereiten Pakete wurden tatsächlich übergeben oder abgeholt.",
                          "The ready parcels were handed over or picked up.",
                        )
                      : L(
                          "Für die bereiten Pakete sollen Testetiketten gebucht werden.",
                          "Book test labels for the ready parcels.",
                        )}
                  </label>
                  <Button
                    size="sm"
                    type="submit"
                    disabled={busy || !confirmation}
                  >
                    {localize(L, names[plan.input.action])}
                  </Button>
                </form>
              )}
            </>
          )}
        </>
      )}
      {pendingId && (
        <>
          <h4 className="[font-weight:var(--ods-weight-semibold)]">
            {result
              ? localize(L, names[result.action])
              : L("Stapelstatus", "Batch status")}
          </h4>
          {result ? (
            <BatchEntries
              key={result.id}
              entries={result.entries}
              shippingBase={shippingBase}
              print={result.action === "print"}
              L={L}
            />
          ) : (
            <p className="text-ods-body">
              {L(
                "Prüfe das Ergebnis des gestarteten Stapels.",
                "Check the outcome of the submitted batch.",
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-ods-8">
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => void run(() => readResult(pendingId))}
            >
              {L("Stapelstatus laden", "Load batch status")}
            </Button>
            {unfinished && (
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setResult(
                      await post<ShipmentWorkflowBatch>(
                        base + "/" + pendingId + "/resume",
                        {},
                      ),
                    );
                    onChanged();
                  })
                }
              >
                {L("Offene Ergebnisse prüfen", "Check outstanding results")}
              </Button>
            )}
            {canDismiss && attempt.current && (
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() => void run(() => execute(attempt.current!))}
              >
                {L("Denselben Stapel erneut senden", "Resend the same batch")}
              </Button>
            )}
            {((result && !unfinished) || (canDismiss && !attempt.current)) && (
              <Button
                size="sm"
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={dismissResult}
              >
                {L("Stapelergebnis schließen", "Close batch result")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
