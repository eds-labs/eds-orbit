"use client";

import { CommerceLifecycleLink } from "@/platform/commerce/lifecycle-link";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useResource, when } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import {
  studioNodeReachable,
  useStudioNavigation,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import {
  logisticsReturnReceipt,
  logisticsReturnReceiptInput,
  type LogisticsReturnDetail,
  type LogisticsReturnListItem,
  type LogisticsReturnReceiptInput,
} from "../../../../../packages/schemas/src/logistics-return";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import {
  logisticsReturnComponentIds,
  logisticsReturnDetailStandardLayout,
  logisticsReturnDetailStudioView,
  logisticsReturnFieldIds,
  logisticsReturnQuickStandardLayout,
  logisticsReturnQuickStudioView,
} from "../../../../../packages/studio/src/logistics-returns";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import { ReturnDispositionAction, ReturnInspection } from "./return-inspection";
import {
  ReturnReplacementAction,
  ReturnReplacementDetails,
} from "./return-replacement";
import { shipmentHref } from "./return-links";
import { useReturnOperation } from "./return-operations";

const labels = {
  de: {
    title: "Retoure",
    quick: "Retouren-Schnellansicht",
    back: "Zurück zu Retouren",
    open: "Retoure öffnen",
    close: "Schnellansicht schließen",
    unavailable: "Diese Retoure ist für dich nicht verfügbar.",
    origin: "Originalsendung öffnen",
    reason: "Retourengrund",
    message: "Nachricht für den Kunden",
    lines: "Retourenpositionen",
    sourceLines: "Keine Originalpositionen verfügbar.",
    article: "Originalposition",
    shipped: "Versandt",
    requested: "Angemeldet",
    received: "Eingegangen",
    pending: "Noch erwartet",
    handling: "Gewünschte Bearbeitung",
    inspect: "Prüfung angefragt",
    replacement_requested: "Ersatz angefragt",
    credit_requested: "Gutschrift angefragt",
    receive: "Wareneingang buchen",
    receiptHeading: "Wareneingänge",
    quantity: "Eingangsmenge",
    confirmed: "Die Ware ist tatsächlich eingegangen.",
    book: "Eingang bestätigen",
    inspectionStock:
      "Die Ware wird in den nicht verkäuflichen Prüfbestand gebucht.",
    inspection: "Prüfung und Disposition",
    dispositionSaved: "Disposition gebucht.",
    replacement: "Ersatzlieferungen",
    replacementSaved: "Ersatzauftrag freigegeben.",
    bookingDenied:
      "Bestandsbuchungen erfordern Buchungsrecht in Logistik und Bestand.",
    cancel: "Abbrechen",
    busy: "Wird gebucht …",
    retry: "Denselben Eingang erneut versuchen",
    saved: "Wareneingang gebucht.",
    refresh: "Retoure neu laden",
    invalid:
      "Gib eine gültige Eingangsmenge ein und bestätige den physischen Eingang.",
    failed:
      "Der Eingang konnte nicht gebucht werden. Prüfe den aktuellen Stand.",
    uncertain:
      "Der Eingang konnte nicht bestätigt werden. Du kannst dieselbe Buchung erneut versuchen.",
    dirty: "Buche den bestätigten Eingang oder verwirf deine Eingaben.",
  },
  en: {
    title: "Return",
    quick: "Return quick view",
    back: "Back to returns",
    open: "Open return",
    close: "Close quick view",
    unavailable: "This return is unavailable to you.",
    origin: "Open original shipment",
    reason: "Return reason",
    message: "Customer message",
    lines: "Return lines",
    sourceLines: "No original shipment lines available.",
    article: "Original line",
    shipped: "Shipped",
    requested: "Requested",
    received: "Received",
    pending: "Still expected",
    handling: "Requested handling",
    inspect: "Inspection requested",
    replacement_requested: "Replacement requested",
    credit_requested: "Credit requested",
    receive: "Record receipt",
    receiptHeading: "Receipts",
    quantity: "Receipt quantity",
    confirmed: "The goods have physically arrived.",
    book: "Confirm receipt",
    inspectionStock: "The goods will enter non-sellable inspection stock.",
    inspection: "Inspection and disposition",
    dispositionSaved: "Disposition recorded.",
    replacement: "Replacements",
    replacementSaved: "Replacement order approved.",
    bookingDenied:
      "Stock bookings require booking access in Logistics and Inventory.",
    cancel: "Cancel",
    busy: "Recording…",
    retry: "Retry the same receipt",
    saved: "Goods receipt recorded.",
    refresh: "Reload return",
    invalid: "Enter a valid receipt quantity and confirm the physical arrival.",
    failed: "The receipt could not be recorded. Check the current return.",
    uncertain:
      "The receipt could not be confirmed. You can retry the same booking.",
    dirty: "Record the confirmed receipt or discard your input.",
  },
};

export function returnStatus(
  state: LogisticsReturnListItem["state"],
  locale: "de" | "en",
) {
  return {
    requested: locale === "de" ? "Angemeldet" : "Requested",
    partially_received:
      locale === "de" ? "Teilweise eingegangen" : "Partially received",
    received: locale === "de" ? "Eingegangen" : "Received",
  }[state];
}

export function ReturnRecord({
  id,
  quick,
  returnTo,
  openFull,
  close,
  onChanged,
}: {
  id: string;
  quick: boolean;
  returnTo: string;
  openFull: () => void;
  close: () => void;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const base = `${financePath(project.id)}/returns/${encodeURIComponent(id)}`;
  const detail = useResource<LogisticsReturnDetail>(base);
  const loaded =
    detail.path === base && detail.data?.id === id && !detail.loading
      ? detail.data
      : null;
  const error = detail.errorPath === base ? detail.error : null;
  const [booked, setBooked] = useState<
    "saved" | "dispositionSaved" | "replacementSaved" | null
  >(null);
  const copy = labels[locale];
  function onBooked(message: NonNullable<typeof booked>) {
    setBooked(message);
    detail.refresh();
    onChanged();
  }
  return (
    <div
      className="work-stack min-w-0"
      data-testid={quick ? "logistics-return-quick" : "logistics-return-detail"}
    >
      {booked && loaded && <Alert kind="success">{copy[booked]}</Alert>}
      {loaded && <CommerceLifecycleLink kind="return" recordId={id} />}
      {error ? (
        [401, 403, 404].includes(error.status) ? (
          <div className="work-stack">
            <Alert>{copy.unavailable}</Alert>
            <Button type="button" size="sm" variant="outline" onClick={close}>
              {quick ? copy.close : copy.back}
            </Button>
          </div>
        ) : (
          <ResourceError error={error} retry={detail.refresh} />
        )
      ) : loaded ? (
        <ReturnLayout
          record={loaded}
          quick={quick}
          returnTo={returnTo}
          openFull={openFull}
          close={close}
          path={base}
          refresh={detail.refresh}
          onReceipt={() => onBooked("saved")}
          onDisposition={() => onBooked("dispositionSaved")}
          onReplacement={() => onBooked("replacementSaved")}
        />
      ) : (
        <Loading />
      )}
    </div>
  );
}

function ReturnLayout({
  record,
  quick,
  returnTo,
  openFull,
  close,
  path,
  refresh,
  onReceipt,
  onDisposition,
  onReplacement,
}: {
  record: LogisticsReturnDetail;
  quick: boolean;
  returnTo: string;
  openFull: () => void;
  close: () => void;
  path: string;
  refresh: () => void;
  onReceipt: () => void;
  onDisposition: () => void;
  onReplacement: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { features, hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const copy = labels[locale];
  const heading = useRef<HTMLHeadingElement>(null);
  const view = quick
    ? logisticsReturnQuickStudioView
    : logisticsReturnDetailStudioView;
  const standardLayout = quick
    ? logisticsReturnQuickStandardLayout
    : logisticsReturnDetailStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioReturns === true,
    view,
    locale,
    standardLayout,
  );
  const access: StudioAccess = {
    view,
    mode: "view",
    canRead: (field) => field.readPermission === "logistics.read",
    canReadComponent: (component) =>
      component.permission === "logistics.read" &&
      (component.id !== logisticsReturnComponentIds.replacement ||
        Boolean(record.replacement)),
  };
  const layout = studio.layout?.nodes.some((node) =>
    studioNodeReachable(node, access),
  )
    ? studio.layout
    : standardLayout(locale);
  const navigation = useStudioNavigation({
    layout,
    locale,
    viewKey: access.view.key,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: !quick,
  });
  const registeredComponents = new Set(
    [...walkStudioNodes(layout.nodes)].flatMap(({ node, ancestors }) =>
      node.kind === "registered" &&
      [node, ...ancestors].every((placement) =>
        studioNodeReachable(placement, access),
      )
        ? [node.componentId]
        : [],
    ),
  );
  const canBook = write && (record.inspection?.canBook ?? true);
  const waitingForReceipt = record.state !== "received";
  const waitingForInspection = record.inspection?.lines.some(
    ({ availableQuantity }) => availableQuantity > 0,
  );
  useEffect(() => {
    if (!quick) heading.current?.focus();
  }, [quick, record.id]);
  const date = (value: string | null) =>
    value ? (
      <time dateTime={value}>{when(value, locale, project.timezone)}</time>
    ) : (
      "—"
    );
  const values: Record<string, ReactNode> = {
    [logisticsReturnFieldIds.reference]: record.reference,
    [logisticsReturnFieldIds.shipmentReference]: record.shipmentReference,
    [logisticsReturnFieldIds.state]: (
      <Badge>{returnStatus(record.state, locale)}</Badge>
    ),
    [logisticsReturnFieldIds.createdAt]: date(record.createdAt),
    [logisticsReturnFieldIds.receivedAt]: date(record.receivedAt),
  };
  const components: Record<string, ReactNode> = {
    [logisticsReturnComponentIds.positions]: (
      <ReturnPositions record={record} />
    ),
    [logisticsReturnComponentIds.inspection]: (
      <ReturnInspection record={record} />
    ),
    [logisticsReturnComponentIds.replacement]: record.replacement && (
      <ReturnReplacementDetails replacement={record.replacement} />
    ),
  };
  const content = (
    <div className="work-stack min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2
          className="min-w-0 font-semibold [overflow-wrap:anywhere]"
          ref={heading}
          tabIndex={-1}
        >
          {record.reference}
        </h2>
        <Badge>{returnStatus(record.state, locale)}</Badge>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 sm:min-h-9"
          onClick={quick ? openFull : close}
        >
          {quick ? copy.open : copy.back}
        </Button>
        {quick && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            onClick={close}
          >
            {copy.close}
          </Button>
        )}
        <Button
          asChild
          size="sm"
          variant="outline"
          className="min-h-11 sm:min-h-9"
        >
          <AppLink
            href={shipmentHref(hrefOf("logistics"), record.originShipmentId)}
          >
            {copy.origin}
          </AppLink>
        </Button>
        <AppLink
          className="text-link"
          href={shipmentHref(hrefOf("logistics"), record.shipmentId)}
        >
          {locale === "de" ? "Rücksendung öffnen" : "Open return shipment"}
        </AppLink>
        {canBook && waitingForReceipt && (
          <ReceiveReturnAction
            record={record}
            path={path}
            onBooked={onReceipt}
            refresh={refresh}
          />
        )}
        {write && (
          <ReturnDispositionAction
            record={record}
            path={path}
            onBooked={onDisposition}
            refresh={refresh}
          />
        )}
        {write && record.replacement && (
          <ReturnReplacementAction
            replacement={record.replacement}
            caseId={record.id}
            reference={record.reference}
            path={`${path}/replacements`}
            onApproved={onReplacement}
          />
        )}
        <ErpStudioLayoutTools
          projectId={project.id}
          locale={locale}
          viewKey={view.key}
          returnTo={returnTo}
          active={studio.active}
        />
      </div>
      {write && !canBook && (waitingForReceipt || waitingForInspection) && (
        <Alert>{copy.bookingDenied}</Alert>
      )}
      {(record.reason || record.customerMessage) && (
        <dl className="record-detail min-w-0">
          {record.reason && (
            <div>
              <dt>{copy.reason}</dt>
              <dd className="[overflow-wrap:anywhere]">{record.reason}</dd>
            </div>
          )}
          {record.customerMessage && (
            <div>
              <dt>{copy.message}</dt>
              <dd className="[overflow-wrap:anywhere]">
                {record.customerMessage}
              </dd>
            </div>
          )}
        </dl>
      )}
      <StudioLayoutRuntime
        {...access}
        layout={layout}
        locale={locale}
        navigation={quick ? undefined : navigation}
        canWrite={() => false}
        renderField={(node, field) => (
          <dl className="record-detail min-w-0">
            <div>
              <dt>{node.label ?? field.label[locale]}</dt>
              <dd className="[overflow-wrap:anywhere]">{values[field.id]}</dd>
            </div>
          </dl>
        )}
        renderComponent={(_node, component) => components[component.id]}
      />
      {(
        [
          [logisticsReturnComponentIds.positions, copy.lines],
          [logisticsReturnComponentIds.inspection, copy.inspection],
          [logisticsReturnComponentIds.replacement, copy.replacement],
        ] as const
      ).map(([componentId, title]) =>
        registeredComponents.has(componentId) ||
        !components[componentId] ? null : (
          <details key={componentId} className="work-stack min-w-0">
            <summary className="min-h-11 cursor-pointer py-2">{title}</summary>
            {components[componentId]}
          </details>
        ),
      )}
    </div>
  );
  return quick ? (
    content
  ) : (
    <RecordWorkspace navigation={navigation.rail}>{content}</RecordWorkspace>
  );
}

function ReturnPositions({ record }: { record: LogisticsReturnDetail }) {
  const { project, locale } = useWorkspace();
  const copy = labels[locale];
  const number = new Intl.NumberFormat(locale);
  return (
    <section
      className="work-stack min-w-0"
      aria-label={copy.lines}
      data-testid="logistics-return-positions"
    >
      {record.lines.length === 0 ? (
        <Empty title={copy.sourceLines} />
      ) : (
        <div
          className="table-wrap max-w-full"
          role="region"
          aria-label={copy.lines}
          tabIndex={0}
        >
          <table className="table-plain-head" aria-label={copy.lines}>
            <thead>
              <tr>
                <th scope="col">{copy.article}</th>
                <th scope="col">{copy.shipped}</th>
                <th scope="col">{copy.requested}</th>
                <th scope="col">{copy.received}</th>
                <th scope="col">{copy.pending}</th>
                <th scope="col">{copy.handling}</th>
              </tr>
            </thead>
            <tbody>
              {record.lines.map((line) => (
                <tr key={line.lineId}>
                  <th
                    scope="row"
                    className="min-w-32 whitespace-normal [overflow-wrap:anywhere]"
                  >
                    {line.description}
                    {line.reason && (
                      <small className="block font-normal text-muted-foreground">
                        {line.reason}
                      </small>
                    )}
                  </th>
                  <td className="whitespace-nowrap">
                    {number.format(line.shippedQuantity)} {line.unitCode}
                  </td>
                  <td className="whitespace-nowrap">
                    {number.format(line.requestedQuantity)} {line.unitCode}
                  </td>
                  <td className="whitespace-nowrap">
                    {number.format(line.receivedQuantity)} {line.unitCode}
                  </td>
                  <td className="whitespace-nowrap">
                    {number.format(
                      line.requestedQuantity - line.receivedQuantity,
                    )}{" "}
                    {line.unitCode}
                  </td>
                  <td>{line.handling ? copy[line.handling] : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {record.receipts.length > 0 && (
        <div className="work-stack">
          <h3 className="font-semibold">{copy.receiptHeading}</h3>
          <ul className="work-stack" data-testid="logistics-return-receipts">
            {record.receipts.map((receipt) => (
              <li key={receipt.id}>
                <time dateTime={receipt.receivedAt}>
                  {when(receipt.receivedAt, locale, project.timezone)}
                </time>
                <ul>
                  {receipt.lines.map((entry) => {
                    const line = record.lines.find(
                      (current) => entry.lineId === current.lineId,
                    );
                    return (
                      <li
                        key={entry.lineId}
                        className="[overflow-wrap:anywhere]"
                      >
                        {line?.description} · {number.format(entry.quantity)}{" "}
                        {line?.unitCode}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ReceiveReturnAction({
  record,
  path,
  onBooked,
  refresh,
}: {
  record: LogisticsReturnDetail;
  path: string;
  onBooked: () => void;
  refresh: () => void;
}) {
  const { locale } = useWorkspace();
  const copy = labels[locale];
  const number = new Intl.NumberFormat(locale);
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const issue = useRef<HTMLDivElement>(null);
  const operation = useReturnOperation<
    LogisticsReturnReceiptInput | { confirmed: true },
    void
  >();
  const legacy = record.mode === "legacy" && !record.inspection;
  const remaining = record.lines.filter(
    (line) => line.requestedQuantity > line.receivedQuantity,
  );
  const transition = useRecordTransition({
    dirty: open && dirty && !operation.retry,
    saving: operation.busy,
    save: async () => false,
    discard: () => setDirty(false),
    locale,
    saveBlockReason: copy.dirty,
  });
  useEffect(() => {
    if (open && operation.error) issue.current?.focus();
  }, [open, operation.error]);

  function close() {
    if (operation.locked()) return;
    transition.run(() => {
      setDirty(false);
      if (!operation.retry) operation.setError(null);
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.locked()) return;
    const form = new FormData(event.currentTarget);
    const confirmed = form.has("confirmed");
    const result = legacy
      ? { success: confirmed, data: { confirmed: true as const } }
      : logisticsReturnReceiptInput.safeParse(
          operation.retry ?? {
            requestId: crypto.randomUUID(),
            confirmed,
            lines: remaining.flatMap(({ lineId }) => {
              const value = form.get(`quantity-${lineId}`);
              return value ? [{ lineId, quantity: Number(value) }] : [];
            }),
          },
        );
    if (!operation.retry && !result.success) {
      operation.setError(copy.invalid);
      return;
    }
    const request = operation.retry ?? result.data;
    if (!request) return;
    void operation.run({
      request,
      send: async (body) => {
        if (legacy) {
          await post(`${path}/receive`, body);
          return;
        }
        const receipt = logisticsReturnReceipt.parse(
          await post<unknown>(`${path}/receipts`, body),
        );
        if (receipt.returnCaseId !== record.id)
          throw new Error("Return receipt mismatch");
      },
      complete: () => {
        setDirty(false);
        setOpen(false);
        onBooked();
      },
      failure: (error) =>
        [401, 403, 404].includes(error.status) ? copy.unavailable : copy.failed,
      uncertain: copy.uncertain,
    });
  }

  if (!legacy && remaining.length === 0 && !operation.retry) return null;
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        size="sm"
        className="min-h-11 sm:min-h-9"
        onClick={() => setOpen(true)}
      >
        {copy.receive}
      </Button>
      {open && (
        <Modal
          title={copy.receive}
          description={record.reference}
          wide
          onClose={close}
        >
          <form
            className="work-stack min-w-0"
            onSubmit={submit}
            onChange={() => setDirty(true)}
            data-testid="logistics-return-receive"
          >
            {operation.error && (
              <div ref={issue} tabIndex={-1}>
                <Alert kind="error">{operation.error}</Alert>
                {!operation.retry && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => transition.run(refresh)}
                  >
                    {copy.refresh}
                  </Button>
                )}
              </div>
            )}
            {record.inspection && <p>{copy.inspectionStock}</p>}
            <fieldset
              disabled={operation.busy || Boolean(operation.retry)}
              className="work-stack min-w-0"
            >
              {!legacy &&
                remaining.map((line) => (
                  <label key={line.lineId} className="grid gap-1">
                    <span className="[overflow-wrap:anywhere]">
                      {line.description}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {copy.pending}{" "}
                      {number.format(
                        line.requestedQuantity - line.receivedQuantity,
                      )}{" "}
                      {line.unitCode}
                    </span>
                    <span>{copy.quantity}</span>
                    <Input
                      type="number"
                      step={1}
                      min={1}
                      max={line.requestedQuantity - line.receivedQuantity}
                      aria-label={`${copy.quantity}: ${line.description}`}
                      name={`quantity-${line.lineId}`}
                    />
                  </label>
                ))}
              <label className="support-check">
                <input type="checkbox" name="confirmed" required />
                {copy.confirmed}
              </label>
            </fieldset>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={operation.busy}
                onClick={close}
              >
                {copy.cancel}
              </Button>
              <Button type="submit" disabled={operation.busy}>
                {operation.busy
                  ? copy.busy
                  : operation.retry
                    ? copy.retry
                    : copy.book}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {transition.dialog}
    </>
  );
}
