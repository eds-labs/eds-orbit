"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError, post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import type { OrderBatchView } from "../../../../../packages/schemas/src/sales-order-batch";
import type { PrintDocumentKind } from "../../../../../packages/schemas/src/erp-document-output";
import { financePath } from "./api";
import { resumeInvoices } from "./invoice-record";
import { orderReviewReason } from "./order-review-text";
import {
  workflowError,
  workflowReason,
  type Localize,
} from "./erp-workflows/text";

type Order = { id: string; label?: string };
type Action = OrderBatchView["action"];
const actions: Record<Action, [string, string]> = {
  release: ["Aufträge freigeben", "Release orders"],
  invoice_draft: ["Rechnungsentwürfe erstellen", "Create invoice drafts"],
  print: ["Dokumente zur Ausgabe übergeben", "Queue documents for printing"],
};
const documents: Record<PrintDocumentKind, [string, string]> = {
  delivery: ["Lieferschein", "Delivery note"],
  invoice: ["Rechnung", "Invoice"],
  confirmation: ["Auftragsbestätigung", "Order confirmation"],
  label: ["Versandlabel", "Shipping label"],
  pick_list: ["Kommissionierliste", "Pick list"],
};
const states = {
  ready: ["Bereit", "Ready"],
  skipped: ["Nicht geeignet", "Ineligible"],
  queued: ["In Verarbeitung", "Processing"],
  succeeded: ["Erledigt", "Done"],
  failed: ["Fehlgeschlagen", "Failed"],
} satisfies Record<
  OrderBatchView["entries"][number]["state"],
  [string, string]
>;
const reasons: Record<string, [string, string]> = {
  SALES_ORDER_BATCH_DOCUMENT_UNAVAILABLE: [
    "Kein passendes Dokument vorhanden.",
    "No matching document is available.",
  ],
  SALES_ORDER_BATCH_INVOICE_EXISTS: [
    "Für diese Lieferung gibt es bereits einen Rechnungsentwurf.",
    "A draft invoice already exists for this delivery.",
  ],
  SALES_ORDER_BATCH_INVOICE_UNAVAILABLE: [
    "Diese Lieferung enthält keine abrechenbare Menge für den Auftrag.",
    "This delivery has no billable quantity for the order.",
  ],
  SALES_ORDER_BATCH_APPROVAL_CHANGED: [
    "Die Daten haben sich seit deiner Bestätigung geändert. Prüfe den Eintrag erneut.",
    "The data changed after confirmation. Check this item again.",
  ],
  SALES_ORDER_BATCH_PRINT_REVIEW_REQUIRED: [
    "Prüfe den vorhandenen Druckauftrag in der Druckwarteschlange.",
    "Check the existing job in the print queue.",
  ],
  SALES_ORDER_BATCH_DOCUMENT_LIMIT: [
    "Die Auswahl enthält mehr als 25 Dokumente. Wähle weniger Aufträge aus.",
    "The selection contains more than 25 documents. Select fewer orders.",
  ],
  SALES_ORDER_BATCH_CHANGED: [
    "Die Daten haben sich geändert. Prüfe den Eintrag erneut.",
    "The data changed. Check this item again.",
  ],
  SALES_ORDER_BATCH_INTERRUPTED: [
    "Die Verarbeitung wurde unterbrochen. Prüfe den Eintrag erneut.",
    "Processing was interrupted. Check this item again.",
  ],
  SALES_ORDER_BATCH_INDIVIDUAL_RELEASE: [
    "Dieser Auftrag benötigt eine Einzelfreigabe.",
    "This order requires individual release.",
  ],
  SALES_ORDER_DRAFT_CONFLICT: [
    "Der Auftrag ist kein freigabefähiger Entwurf mehr.",
    "The order is no longer an eligible draft.",
  ],
  SALES_ORDER_REVIEW_REQUIRED: [
    "Öffne die Auftragsprüfung für die Einzelfreigabe.",
    "Open order review to release this order individually.",
  ],
  ORDER_REVIEW_REASON_REQUIRED: [
    "Eine begründete Einzelfreigabe ist erforderlich.",
    "An individual release with a reason is required.",
  ],
};

function batchReason(code: string | undefined, L: Localize) {
  if (!code) return;
  const message = reasons[code];
  if (message) return L(...message);
  if (code.startsWith("ORDER_REVIEW_") || code.endsWith("_REVIEW_HOLD"))
    return orderReviewReason(code, L);
  const known = workflowReason(code, L);
  return known === code
    ? L(`Eintrag prüfen (${code}).`, `Review this item (${code}).`)
    : known;
}

export function OrderBatchActions({
  orders,
  canWrite,
  allowRelease,
  onChange,
}: {
  orders: readonly Order[];
  canWrite: boolean;
  allowRelease?: boolean;
  onChange: () => void;
}) {
  const { identity, project, locale } = useWorkspace();
  if (!canWrite) return null;
  return (
    <ScopedOrderBatchActions
      key={`${identity.user.id}/${project.workspaceId}/${project.id}`}
      orders={orders}
      allowRelease={allowRelease}
      onChange={onChange}
      projectId={project.id}
      locale={locale}
    />
  );
}

function ScopedOrderBatchActions({
  orders,
  allowRelease,
  onChange,
  projectId,
  locale,
}: {
  orders: readonly Order[];
  allowRelease?: boolean;
  onChange: () => void;
  projectId: string;
  locale: string;
}) {
  const { features } = useShell();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [dialog, setDialog] = useState<{
    action: Action | "history";
    orders: readonly Order[];
  }>();
  const available: Action[] = [
    ...(allowRelease ? ["release" as const] : []),
    "invoice_draft",
  ];
  if (features?.erpDocumentOutput === true) available.push("print");
  return (
    <>
      {orders.length > 0 &&
        available.map((action) => (
          <Button
            key={action}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDialog({ action, orders: orders.slice() })}
          >
            {L(...actions[action])}
          </Button>
        ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setDialog({ action: "history", orders: orders.slice() })}
      >
        {L("Stapelverlauf", "Batch history")}
      </Button>
      {dialog &&
        createPortal(
          <OrderBatchDialog
            {...dialog}
            L={L}
            base={`${financePath(projectId)}/sales/order-batches`}
            close={() => setDialog(undefined)}
            onChange={onChange}
          />,
          document.body,
        )}
    </>
  );
}

function OrderBatchDialog({
  action,
  orders,
  base,
  L,
  onChange,
  close,
}: {
  action: Action | "history";
  orders: readonly Order[];
  base: string;
  L: Localize;
  onChange: () => void;
  close: () => void;
}) {
  const { hrefOf } = useShell();
  const [batch, setBatch] = useState<OrderBatchView>();
  const [kind, setKind] = useState<PrintDocumentKind>("delivery");
  const [site, setSite] = useState("");
  const [workplace, setWorkplace] = useState("");
  const request = useRef<{ id: string; key: string } | undefined>(undefined);
  const mutation = useMutation();
  const history = useResource<
    { id: string; action: Action; updatedAt: string }[]
  >(action === "history" && !batch ? base : null);
  const [pollError, setPollError] = useState(false);
  const runningId = batch?.entries.some(({ state }) => state === "queued")
    ? batch.id
    : undefined;
  const refresh = useRef(onChange);
  useEffect(() => {
    refresh.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (!runningId) return;
    let active = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const updated = await api<OrderBatchView>(`${base}/${runningId}`, {
          signal: controller.signal,
        });
        if (!active) return;
        setPollError(false);
        setBatch((previous) =>
          previous && previous.revision > updated.revision ? previous : updated,
        );
        if (!updated.entries.some(({ state }) => state === "queued")) {
          refresh.current();
          return;
        }
      } catch {
        if (!active) return;
        setPollError(true);
      }
      timer = setTimeout(() => void poll(), 1500);
    }
    timer = setTimeout(() => void poll(), 1200);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [base, runningId]);

  function submit(task: () => Promise<OrderBatchView>) {
    void mutation.run(async () => {
      try {
        const value = await task();
        setBatch(value);
      } catch (error) {
        const message = error instanceof ApiError && reasons[error.code];
        throw new Error(message ? L(...message) : workflowError(error, L));
      }
    });
  }

  function preview() {
    if (action === "history") return;
    const print =
      action === "print"
        ? {
            kind,
            location: {
              site: site.trim(),
              ...(workplace.trim() && { workplace: workplace.trim() }),
            },
          }
        : {};
    const key = JSON.stringify(print);
    if (request.current?.key !== key)
      request.current = { id: crypto.randomUUID(), key };
    const id = request.current.id;
    submit(() =>
      post(base, {
        id,
        action,
        orderIds: orders.map((order) => order.id),
        ...print,
      }),
    );
  }

  const loadInitial = useEffectEvent(() => {
    if (action === "release" || action === "invoice_draft") preview();
  });
  useEffect(() => {
    loadInitial();
  }, []);

  const ready =
    batch?.entries.filter(({ state }) => state === "ready").length ?? 0;
  const finished =
    batch?.entries.filter(({ state }) => state === "succeeded").length ?? 0;
  return (
    <Modal
      title={
        action === "history"
          ? L("Stapelverlauf", "Batch history")
          : L(...actions[action])
      }
      closeLabel={L("Schließen", "Close")}
      onClose={close}
    >
      <div className="work-stack">
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        {pollError && (
          <Alert kind="warning">
            {L(
              "Der Status konnte vorübergehend nicht geladen werden.",
              "The status is temporarily unavailable.",
            )}
          </Alert>
        )}
        {batch ? (
          <>
            <p role="status">
              {L(
                `${finished} erledigt · ${ready} bereit`,
                `${finished} done · ${ready} ready`,
              )}
            </p>
            <ul className="work-stack">
              {batch.entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center gap-ods-8 break-all"
                >
                  <span>
                    {entry.reference ??
                      orders.find(({ id }) => id === entry.orderId)?.label ??
                      entry.orderId}
                  </span>
                  <Badge
                    tone={
                      entry.state === "failed" || entry.state === "skipped"
                        ? "warning"
                        : "neutral"
                    }
                  >
                    {L(...states[entry.state])}
                  </Badge>
                  {entry.details && <span>{entry.details}</span>}
                  {entry.code && <span>{batchReason(entry.code, L)}</span>}
                  {entry.resultId && batch.action === "invoice_draft" && (
                    <AppLink
                      href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind: "invoice", mode: "draft", id: entry.resultId, [resumeInvoices]: "1" })}`}
                    >
                      {L("Entwurf öffnen", "Open draft")}
                    </AppLink>
                  )}
                  {entry.resultId && batch.action === "print" && (
                    <AppLink
                      href={`${hrefOf("sales-erp-workflows")}?view=output&job=${encodeURIComponent(entry.resultId)}`}
                    >
                      {L("Druckwarteschlange", "Print queue")}
                    </AppLink>
                  )}
                  {entry.state === "failed" &&
                    !entry.resultId &&
                    !runningId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={mutation.pending}
                        onClick={() =>
                          submit(() =>
                            post(`${base}/${batch.id}/retry-preview`, {
                              revision: batch.revision,
                              entryId: entry.id,
                            }),
                          )
                        }
                      >
                        {L("Erneut prüfen", "Check again")}
                      </Button>
                    )}
                </li>
              ))}
            </ul>
            {ready > 0 && (
              <Button
                type="button"
                disabled={mutation.pending || Boolean(runningId)}
                onClick={() =>
                  submit(() =>
                    post(`${base}/${batch.id}/confirm`, {
                      revision: batch.revision,
                      confirmed: true,
                    }),
                  )
                }
              >
                {ready === 1
                  ? L("1 Eintrag bestätigen", "Confirm 1 item")
                  : L(`${ready} Einträge bestätigen`, `Confirm ${ready} items`)}
              </Button>
            )}
            {action === "history" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setBatch(undefined)}
              >
                {L("Verlauf", "History")}
              </Button>
            )}
          </>
        ) : action === "history" ? (
          <>
            {history.loading ? (
              <p role="status">{L("Wird geladen …", "Loading…")}</p>
            ) : history.error ? (
              <Alert kind="error">{workflowError(history.error, L)}</Alert>
            ) : !history.data?.length ? (
              <p>
                {L("Es gibt noch keine Stapel.", "There are no batches yet.")}
              </p>
            ) : (
              <ul className="work-stack">
                {history.data.map((item) => (
                  <li key={item.id}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={mutation.pending}
                      onClick={() => submit(() => api(`${base}/${item.id}`))}
                    >
                      {L(...actions[item.action])} ·{" "}
                      {new Date(item.updatedAt).toLocaleString(
                        L("de-DE", "en-GB"),
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <form
            className="work-stack"
            onSubmit={(event) => {
              event.preventDefault();
              preview();
            }}
          >
            <p>
              {L(
                `${orders.length} Aufträge ausgewählt`,
                `${orders.length} orders selected`,
              )}
            </p>
            {action === "print" && (
              <>
                <label className="grid gap-ods-4">
                  {L("Dokument", "Document")}
                  <select
                    className="input"
                    value={kind}
                    disabled={mutation.pending}
                    onChange={(event) =>
                      setKind(event.currentTarget.value as PrintDocumentKind)
                    }
                  >
                    {Object.entries(documents).map(([id, label]) => (
                      <option key={id} value={id}>
                        {L(...label)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-ods-4">
                  {L("Standort", "Site")}
                  <Input
                    required
                    maxLength={100}
                    value={site}
                    disabled={mutation.pending}
                    onChange={(event) => setSite(event.currentTarget.value)}
                  />
                </label>
                <label className="grid gap-ods-4">
                  {L("Arbeitsplatz (optional)", "Workplace (optional)")}
                  <Input
                    maxLength={100}
                    value={workplace}
                    disabled={mutation.pending}
                    onChange={(event) =>
                      setWorkplace(event.currentTarget.value)
                    }
                  />
                </label>
              </>
            )}
            {action !== "print" && !mutation.error ? (
              <Loading
                label={L("Auswahl wird geprüft …", "Checking selection…")}
              />
            ) : (
              <Button
                type="submit"
                disabled={
                  mutation.pending || (action === "print" && !site.trim())
                }
              >
                {L("Eignung prüfen", "Check eligibility")}
              </Button>
            )}
          </form>
        )}
      </div>
    </Modal>
  );
}
