"use client";

import { Toolbar } from "@/platform/ui/layout-patterns";

import { useEffect, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Textarea,
  Select,
} from "@/components/ui/primitives";
import { ApiError, post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  orderReviewStatus as reviewStatusSchema,
  type OrderReviewList,
  type OrderReviewReason,
  type OrderReviewView,
} from "../../../../../packages/schemas/src/sales-order-review";
import { useFinanceAccess } from "./access";
import { orderDraftHref } from "./api";
import {
  orderReviewError,
  orderReviewPath,
  orderReviewReason,
  orderReviewSourceName,
  orderReviewStatus,
  type ReviewLocalize,
} from "./order-review-text";

export function OrderReviewReasons({
  reasons,
  L,
}: {
  reasons: OrderReviewReason[];
  L: ReviewLocalize;
}) {
  if (!reasons.length) return null;
  const levels = {
    hard: L("Sperre", "Hold"),
    review: L("Prüfung", "Review"),
    waiting: L("Ausstehend", "Waiting"),
    informational: L("Hinweis", "Information"),
  };
  const amountFields = {
    net: L("Nettosumme", "Net total"),
    tax: L("Steuerbetrag", "Tax amount"),
    gross: L("Gesamtsumme", "Gross total"),
    shippingGross: L("Versandkosten", "Shipping charges"),
    unitNet: L("Nettostückpreis", "Net unit price"),
    payment: L("Zahlbetrag", "Payment amount"),
  };
  return (
    <ul className="grid gap-ods-4">
      {reasons.map(({ code, level, lineId, amounts }, index) => (
        <li
          key={`${code}:${lineId ?? ""}:${index}`}
          className="break-words [overflow-wrap:anywhere]"
        >
          <Badge
            tone={
              level === "hard"
                ? "danger"
                : level === "informational"
                  ? "neutral"
                  : "warning"
            }
          >
            {levels[level]}
          </Badge>{" "}
          {orderReviewReason(code, L)}
          {amounts && (
            <small className="block">
              {amountFields[amounts.field]}
              {" · "}
              {L("Erwartet", "Expected")}{" "}
              {L(amounts.expected.replace(".", ","), amounts.expected)}{" "}
              {amounts.currency}
              {" · "}
              {L("Übermittelt", "Received")}{" "}
              {L(amounts.actual.replace(".", ","), amounts.actual)}{" "}
              {amounts.currency}
            </small>
          )}
        </li>
      ))}
    </ul>
  );
}

function ReviewStatusBadge({
  status,
  L,
}: {
  status: OrderReviewView["status"];
  L: ReviewLocalize;
}) {
  const tone =
    status === "released"
      ? "success"
      : status === "failed"
        ? "danger"
        : status === "waiting" || status === "needs_review"
          ? "warning"
          : status === "pending"
            ? "blue"
            : "neutral";
  return <Badge tone={tone}>{orderReviewStatus(status, L)}</Badge>;
}

function reviewReference(row: OrderReviewView, L: ReviewLocalize) {
  return (
    row.orderReference ||
    row.commerce?.externalOrderNumber ||
    row.sourceReference ||
    (row.orderId ? L("Auftrag", "Order") : L("Importvorgang", "Imported order"))
  );
}

function ReviewOrderLink({
  row,
  L,
}: {
  row: OrderReviewView;
  L: ReviewLocalize;
}) {
  const { hrefOf } = useShell();
  if (!row.orderId) return null;
  const base = hrefOf("sales-record");
  const href =
    row.status === "released"
      ? `${base}?${new URLSearchParams({ kind: "order", id: row.orderId })}`
      : orderDraftHref(base, "edit", row.orderId);
  return (
    <Button asChild size="sm" variant="outline">
      <AppLink href={href} prefetch={false}>
        {row.status === "released"
          ? L("Auftrag öffnen", "Open order")
          : L("Entwurf öffnen", "Open draft")}
      </AppLink>
    </Button>
  );
}

function CommerceOrderContext({ row, L }: { row: OrderReviewView; L: ReviewLocalize }) {
  const info = row.commerce;
  if (!info) return null;
  const stock = {
    native: L("Native Reservierung", "Native reservation"),
    awaiting_handoff: L("Reservierungsübernahme ausstehend", "Awaiting reservation transfer"),
    bound: L("In Orbit reserviert", "Reserved in Orbit"),
  };
  const status: Record<string, string> = {
    accepted: L("In Warteschlange", "Queued"),
    needs_review: L("Klärung erforderlich", "Needs clarification"),
    draft_created: L("Entwurf angelegt", "Draft created"),
    failed: L("Verarbeitung fehlgeschlagen", "Processing failed"),
  };
  return <dl className="grid gap-ods-4">
    <div><dt>{L("Externe Bestellnummer", "External order number")}</dt><dd>{info.externalOrderNumber}</dd></div>
    {info.channelName && <div><dt>{L("Verkaufskanal", "Sales channel")}</dt><dd>{info.channelName}</dd></div>}
    <div><dt>{L("Importstatus", "Import status")}</dt><dd>{status[info.importStatus] ?? info.importStatus}</dd></div>
    <div><dt>{L("Bestand", "Stock")}</dt><dd>{stock[info.reservationStatus]}</dd></div>
    {info.issueCodes.length > 0 && <div><dt>{L("Importklärung", "Import clarification")}</dt>
      <dd>{info.issueCodes.map(code => orderReviewReason(code, L)).join(" · ")}</dd></div>}
  </dl>;
}

function ReviewActions({
  review,
  path,
  onChanged,
  L,
}: {
  review: OrderReviewView;
  path: string;
  onChanged: () => void;
  L: ReviewLocalize;
}) {
  const { write } = useFinanceAccess();
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const mutation = useMutation(onChanged);
  const needsReason = review.reasons.some(({ level }) => level === "review");
  const canRelease = write && review.canRelease === true;
  const canRecheck = write && review.canRecheck === true;
  const hasDraft = review.orderId !== null;

  function act(action: "recheck" | "release") {
    void mutation.run(async () => {
      try {
        return await post<OrderReviewView>(`${path}/${action}`, {
          expectedVersion: review.version,
          ...(action === "release" && reason.trim()
            ? { reason: reason.trim() }
            : {}),
        });
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.code === "ORDER_REVIEW_REASON_REQUIRED"
        )
          setConfirming(true);
        throw new Error(orderReviewError(error, L));
      }
    });
  }

  function release(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canRelease && (!needsReason || reason.trim())) act("release");
  }

  return (
    <div className="work-stack min-w-0">
      <div className="flex flex-wrap gap-ods-8">
        {hasDraft && <ReviewOrderLink row={review} L={L} />}
        {canRecheck && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={mutation.pending}
            onClick={() => act("recheck")}
          >
            {L("Erneut prüfen", "Recheck")}
          </Button>
        )}
        {canRelease && !confirming && (
          <Button
            type="button"
            size="sm"
            disabled={mutation.pending}
            onClick={() => {
              if (needsReason) setConfirming(true);
              else act("release");
            }}
          >
            {L("Manuell freigeben", "Release manually")}
          </Button>
        )}
      </div>
      {canRelease && confirming && (
        <form className="work-stack min-w-0" onSubmit={release}>
          <label className="grid gap-ods-4">
            {L(
              "Begründung für die manuelle Freigabe",
              "Reason for manual release",
            )}
            <Textarea
              autoFocus
              density="compact"
              rows={3}
              required
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap gap-ods-8">
            <Button
              type="submit"
              size="sm"
              disabled={mutation.pending || !reason.trim()}
            >
              {L("Auftrag freigeben", "Release order")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setConfirming(false)}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </form>
      )}
      {mutation.error && (
        <Alert kind="error">
          {mutation.error}{" "}
          <Button type="button" size="sm" variant="ghost" onClick={onChanged}>
            {L("Prüfvorgang aktualisieren", "Refresh review")}
          </Button>
        </Alert>
      )}
    </div>
  );
}

export function SalesOrderReviewQueue({ selected }: { selected?: string }) {
  const { project, locale } = useWorkspace();
  const L: ReviewLocalize = (de, en) => (locale === "de" ? de : en);
  const base = orderReviewPath(project.id);
  const [status, setStatus] = useState<OrderReviewView["status"] | "">(
    "needs_review",
  );
  const [cursors, setCursors] = useState<string[]>([]);
  const [active, setActive] = useState(selected);
  useEffect(() => setActive(selected), [selected]);
  const query = new URLSearchParams({ limit: "25" });
  if (status) query.set("status", status);
  const cursor = cursors.at(-1);
  if (cursor) query.set("cursor", cursor);
  const path = `${base}?${query}`;
  const detailPath = active ? `${base}/${encodeURIComponent(active)}` : null;
  const resource = useResource<OrderReviewList>(path);
  const detail = useResource<OrderReviewView>(detailPath);
  const list =
    resource.path === path && !resource.loading ? resource.data : null;
  const review =
    detail.path === detailPath && !detail.loading ? detail.data : null;
  const failed = resource.errorPath === path;
  const detailFailed = detailPath && detail.errorPath === detailPath;
  function refresh() {
    resource.refresh();
    detail.refresh();
  }
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Auftragsprüfung", "Order review")}
      data-testid="sales-order-review-queue"
    >
      <Toolbar
        filters={
          <label className="grid gap-ods-4">
            {L("Prüfstatus", "Review status")}
            <Select
              density="compact"
              value={status}
              onChange={(event) => {
                setStatus(
                  reviewStatusSchema.safeParse(event.currentTarget.value).data ??
                    "",
                );
                setCursors([]);
              }}
            >
              <option value="">
                {L("Alle Prüfstatus", "All review statuses")}
              </option>
              {reviewStatusSchema.options.map((value) => (
                <option key={value} value={value}>
                  {orderReviewStatus(value, L)}
                </option>
              ))}
            </Select>
          </label>
        }
        actions={
          <Button type="button" variant="outline" onClick={refresh}>
            {L("Aktualisieren", "Refresh")}
          </Button>
        }
      />
      {failed ? (
        <Alert kind="error">{orderReviewError(resource.error, L)}</Alert>
      ) : !list ? (
        <Loading
          label={L("Prüfvorgänge werden geladen …", "Loading order reviews…")}
        />
      ) : list.items.length ? (
        <div className="table-wrap">
          <table className="table-plain-head stacked-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  {L("Auftrag", "Order")}
                </th>
                <th scope="col" role="columnheader">
                  {L("Quelle", "Source")}
                </th>
                <th scope="col" role="columnheader">
                  {L("Prüfstatus", "Review status")}
                </th>
                <th scope="col" role="columnheader">
                  {L("Prüfgrund", "Review reason")}
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.items.map((row) => (
                <tr role="row" key={row.id} aria-selected={row.id === active}>
                  <td role="cell">
                    <button
                      className="row-button break-words [overflow-wrap:anywhere]"
                      type="button"
                      aria-expanded={row.id === active}
                      aria-controls={active ? "sales-review-detail" : undefined}
                      onClick={() =>
                        setActive((current) =>
                          current === row.id ? undefined : row.id,
                        )
                      }
                    >
                      {reviewReference(row, L)}
                    </button>
                  </td>
                  <td role="cell">
                    {orderReviewSourceName(row.source.kind, L)}
                  </td>
                  <td role="cell">
                    <ReviewStatusBadge status={row.status} L={L} />
                  </td>
                  <td
                    role="cell"
                    className="break-words [overflow-wrap:anywhere]"
                  >
                    {row.reasons[0]
                      ? orderReviewReason(row.reasons[0].code, L)
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title={L(
            "Keine Prüfvorgänge in dieser Auswahl",
            "No reviews match this selection",
          )}
        />
      )}
      {(cursors.length > 0 || list?.nextCursor) && (
        <nav
          className="flex flex-wrap gap-ods-8"
          aria-label={L("Seiten der Prüfvorgänge", "Review result pages")}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!cursors.length}
            onClick={() => setCursors((previous) => previous.slice(0, -1))}
          >
            {L("Vorherige Seite", "Previous page")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!list?.nextCursor}
            onClick={() => {
              if (list?.nextCursor)
                setCursors((previous) => [...previous, list.nextCursor!]);
            }}
          >
            {L("Nächste Seite", "Next page")}
          </Button>
        </nav>
      )}
      {active && (
        <section
          id="sales-review-detail"
          className="card work-stack min-w-0"
          aria-label={L("Details zum Prüfvorgang", "Review details")}
        >
          {detailFailed ? (
            <Alert kind="error">{orderReviewError(detail.error, L)}</Alert>
          ) : review && detailPath ? (
            <>
              <h2 className="[font-weight:var(--ods-weight-semibold)] break-words">
                {reviewReference(review, L)}
              </h2>
              <div>
                <ReviewStatusBadge status={review.status} L={L} />
              </div>
              <CommerceOrderContext row={review} L={L} />
              {review.reservationLifecycle?.expired &&
                <Alert kind="info">{L("Eine Reservierung ist abgelaufen. Die offene Menge bleibt im Auftrag.", "A reservation expired. The outstanding quantity remains on the order.")}</Alert>}
              {review.reservationLifecycle?.protected &&
                <Alert kind="info">{L("Eine Reservierung ist vor der automatischen Freigabe geschützt.", "A reservation is protected from automatic release.")}</Alert>}
              <OrderReviewReasons reasons={review.reasons} L={L} />
              <ReviewActions
                key={`${review.id}:${review.version}`}
                review={review}
                path={detailPath}
                onChanged={refresh}
                L={L}
              />
            </>
          ) : (
            <Loading
              label={L("Prüfvorgang wird geladen …", "Loading review…")}
            />
          )}
        </section>
      )}
    </section>
  );
}

export function DraftReviewSummary({
  orderId,
  orderVersion,
  checked,
}: {
  orderId: string;
  orderVersion: number;
  checked?: OrderReviewView;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const L: ReviewLocalize = (de, en) => (locale === "de" ? de : en);
  const path = `${orderReviewPath(project.id)}?${new URLSearchParams({ orderId, limit: "1" })}`;
  const result = useResource<OrderReviewList>(path);
  const current =
    result.path === path && !result.loading ? result.data?.items[0] : undefined;
  const latest =
    current && (!checked || current.version >= checked.version)
      ? current
      : checked;
  useEffect(
    () => result.refresh(),
    [orderVersion, checked?.version, result.refresh],
  );
  useEffect(() => {
    if (latest?.status !== "pending") return;
    const timer = window.setTimeout(result.refresh, 3500);
    return () => window.clearTimeout(timer);
  }, [latest?.status, result.loading, result.refresh]);
  if (result.errorPath === path && !latest)
    return <Alert kind="error">{orderReviewError(result.error, L)}</Alert>;
  if (!latest) return null;
  const href = `${hrefOf("sales-orders")}?${new URLSearchParams({ view: "review", review: latest.id })}`;
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Auftragsprüfung", "Order review")}
    >
      <div className="flex flex-wrap items-center gap-ods-8">
        <ReviewStatusBadge status={latest.status} L={L} />
        <AppLink className="text-link" href={href} prefetch={false}>
          {L("Prüfvorgang öffnen", "Open review")}
        </AppLink>
        {latest.status === "released" && <ReviewOrderLink row={latest} L={L} />}
      </div>
      <CommerceOrderContext row={latest} L={L} />
      <OrderReviewReasons reasons={latest.reasons} L={L} />
    </section>
  );
}
