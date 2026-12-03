"use client";

import { useEffect, useState } from "react";
import type { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import type {
  ApprovePurchaseReplacement,
  PurchaseReplacement,
  RecordPurchaseReplacementReceipt,
  purchaseReplacementPage,
  purchaseReplacementReceiptPage,
} from "../../../../../packages/schemas/src/purchasing-replacements";
import type { purchaseReceiptPositions } from "../../../../../packages/schemas/src/purchasing-receipts";
import type { PurchaseOrder } from "../../../../../packages/schemas/src/purchasing-orders";
import {
  formQuantity,
  formText,
  PurchaseQuantityAction,
  purchaseQuantityText,
  QuantityInput,
} from "./purchase-quantity-action";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

type Availability = { quantity: string; stockQuantity: number };
type ReplacementPage = z.output<typeof purchaseReplacementPage>;
type ReceiptPage = z.output<typeof purchaseReplacementReceiptPage>;
type Positions = z.output<typeof purchaseReceiptPositions>;
type PendingChange = (pending: boolean) => void;

function HistoryPages({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  if (total <= pageSize) return null;
  return (
    <div className={styles.actions}>
      <Button
        type="button"
        variant="outline"
        disabled={page === 1}
        onClick={() => onPage(page - 1)}
      >
        {L("Zurück", "Previous")}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={page * pageSize >= total}
        onClick={() => onPage(page + 1)}
      >
        {L("Weiter", "Next")}
      </Button>
    </div>
  );
}

export function ApproveReplacementAction({
  path,
  returnLineId,
  unit,
  disabled,
  onPending,
  onApproved,
}: {
  path: string;
  returnLineId: string;
  unit: string;
  disabled: boolean;
  onPending: PendingChange;
  onApproved: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [opened, setOpened] = useState(false);
  const availability = useScopedResource<Availability>(
    opened ? `${path}/replacement-availability/${returnLineId}` : null,
  );
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        {L("Ersatzlieferung vorbereiten", "Prepare replacement")}
      </summary>
      <div className={styles.stack}>
        {opened && availability.loading && (
          <Loading
            label={L("Ersatzmenge lädt …", "Loading replacement quantity…")}
          />
        )}
        {availability.error && (
          <Alert kind="error">
            {purchasingError(availability.error, locale)}
          </Alert>
        )}
        {availability.data && (
          <span>
            {L("Noch freigebbar", "Available to approve")}{" "}
            {purchaseQuantityText(availability.data.quantity, locale)} {unit}
          </span>
        )}
        {opened && (
          <PurchaseQuantityAction<Omit<ApprovePurchaseReplacement, "requestId">>
            path={`${path}/replacements`}
            entry={returnLineId}
            action={L("Ersatzlieferung freigeben", "Approve replacement")}
            disabled={
              disabled || availability.loading || Boolean(availability.error)
            }
            unavailable={!availability.data?.stockQuantity}
            onPending={onPending}
            onCommitted={() => {
              availability.refresh();
              onApproved();
            }}
            recoveryPath={(requestId) =>
              `${path}/replacements/by-request/${requestId}`
            }
            makeBody={(body) => ({
              returnLineId,
              quantity: formQuantity(body),
              supplierReference:
                formText(body, "supplierReference") || undefined,
            })}
          >
            <QuantityInput
              label={L("Ersatzmenge", "Replacement quantity")}
              unit={unit}
            />
            <label className={styles.field}>
              {L("Lieferantenreferenz", "Supplier reference")}
              <Input name="supplierReference" maxLength={120} />
            </label>
          </PurchaseQuantityAction>
        )}
      </div>
    </details>
  );
}

export function PurchaseReplacementHistory({
  path,
  orderLines,
  canReceive,
  disabled,
  revision,
  onPending,
}: {
  path: string;
  orderLines: Map<string, PurchaseOrder["lines"][number]>;
  canReceive: boolean;
  disabled: boolean;
  revision: number;
  onPending: PendingChange;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [opened, setOpened] = useState(false);
  const [page, setPage] = useState(1);
  const [openReceipts, setOpenReceipts] = useState<Set<string>>(
    () => new Set(),
  );
  const orders = useScopedResource<ReplacementPage>(
    opened ? `${path}/replacements?page=${page}` : null,
  );
  const refresh = orders.refresh;
  useEffect(() => {
    if (revision) refresh();
  }, [revision, refresh]);
  const statuses = {
    open: L("Offen", "Open"),
    partial: L("Teilweise erhalten", "Partially received"),
    completed: L("Vollständig erhalten", "Completed"),
  };
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>{L("Ersatzlieferungen", "Replacements")}</summary>
      <div className={styles.stack}>
        {opened && orders.loading && (
          <Loading label={L("Lädt …", "Loading…")} />
        )}
        {orders.error && (
          <Alert kind="error">{purchasingError(orders.error, locale)}</Alert>
        )}
        {orders.data?.total === 0 && (
          <Empty title={L("Keine Ersatzlieferungen", "No replacements")} />
        )}
        {!!orders.data?.items.length && (
          <ul className={styles.sourceList}>
            {orders.data.items.map((row) => (
              <li key={row.id} className={styles.sourceRow}>
                <strong>{orderLines.get(row.orderLineId)?.articleName}</strong>
                {row.supplierReference && <span>{row.supplierReference}</span>}
                <span>{statuses[row.status]}</span>
                <span>
                  {L("Freigegeben", "Approved")}{" "}
                  {purchaseQuantityText(row.approvedQuantity, locale)}{" "}
                  {row.unitCode}
                </span>
                <span>
                  {L("Erhalten", "Received")}{" "}
                  {purchaseQuantityText(row.receivedQuantity, locale)}{" "}
                  {row.unitCode}
                </span>
                <span>
                  {L("Offener Ersatz", "Outstanding replacement")}{" "}
                  {purchaseQuantityText(row.remainingQuantity, locale)}{" "}
                  {row.unitCode}
                </span>
                <div className={styles.receiptLine}>
                  <ReplacementReceiptHistory
                    path={path}
                    replacement={row}
                    canReceive={canReceive}
                    opened={openReceipts.has(row.id)}
                    onOpen={(open) => {
                      setOpenReceipts((previous) => {
                        const next = new Set(previous);
                        if (open) next.add(row.id);
                        else next.delete(row.id);
                        return next;
                      });
                    }}
                    disabled={disabled}
                    onPending={onPending}
                    onReceipt={refresh}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        {orders.data && (
          <HistoryPages
            page={page}
            pageSize={orders.data.pageSize}
            total={orders.data.total}
            onPage={setPage}
          />
        )}
      </div>
    </details>
  );
}

function ReplacementReceiptHistory({
  path,
  replacement,
  canReceive,
  opened,
  onOpen,
  disabled,
  onPending,
  onReceipt,
}: {
  path: string;
  replacement: PurchaseReplacement;
  canReceive: boolean;
  opened: boolean;
  onOpen: (open: boolean) => void;
  disabled: boolean;
  onPending: PendingChange;
  onReceipt: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [page, setPage] = useState(1);
  const receiptsPath = `${path}/replacements/${replacement.id}/receipts`;
  const receipts = useScopedResource<ReceiptPage>(
    opened ? `${receiptsPath}?page=${page}` : null,
  );
  const positions = useScopedResource<Positions>(
    opened && canReceive
      ? `${path}/lines/${replacement.orderLineId}/positions`
      : null,
  );
  const choices = positions.data?.items ?? [];
  return (
    <details
      open={opened}
      onToggle={(event) => onOpen(event.currentTarget.open)}
    >
      <summary>{L("Ersatzwareneingänge", "Replacement receipts")}</summary>
      <div className={styles.stack}>
        {opened && receipts.loading && (
          <Loading label={L("Lädt …", "Loading…")} />
        )}
        {receipts.error && (
          <Alert kind="error">{purchasingError(receipts.error, locale)}</Alert>
        )}
        {positions.error && (
          <Alert kind="error">{purchasingError(positions.error, locale)}</Alert>
        )}
        {positions.data &&
          choices.length === 0 &&
          replacement.remainingBaseQuantity > 0 && (
            <Alert kind="warning">
              {L(
                "Kein passender Lagerplatz verfügbar.",
                "No compatible stock position is available.",
              )}
            </Alert>
          )}
        {opened && canReceive && (
          <PurchaseQuantityAction<
            Omit<RecordPurchaseReplacementReceipt, "requestId">
          >
            path={receiptsPath}
            entry={replacement.id}
            action={L("Ersatzwareneingang buchen", "Post replacement receipt")}
            disabled={disabled}
            unavailable={
              !choices.length || replacement.remainingBaseQuantity === 0
            }
            onPending={onPending}
            onCommitted={() => {
              receipts.refresh();
              onReceipt();
            }}
            recoveryPath={(requestId) => `${receiptsPath}/${requestId}`}
            makeBody={(body) => ({
              stockPositionId: formText(body, "stockPositionId"),
              quantity: formQuantity(body),
            })}
          >
            <label className={styles.field}>
              {L("Lagerplatz für Ersatz", "Replacement stock position")}
              <select className="input" required name="stockPositionId">
                <option value="">{L("Auswählen", "Select")}</option>
                {choices.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.location}
                  </option>
                ))}
              </select>
            </label>
            <QuantityInput
              label={L(
                "Erhaltene Ersatzmenge",
                "Received replacement quantity",
              )}
              unit={replacement.unitCode}
            />
          </PurchaseQuantityAction>
        )}
        {!!receipts.data?.items.length && (
          <ul className={styles.sourceList}>
            {receipts.data.items.map((receipt) => (
              <li key={receipt.id} className={styles.sourceRow}>
                <time dateTime={receipt.receivedAt}>
                  {new Date(receipt.receivedAt).toLocaleString(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
                <span>
                  {purchaseQuantityText(receipt.quantity, locale)}{" "}
                  {replacement.unitCode}
                </span>
              </li>
            ))}
          </ul>
        )}
        {receipts.data && (
          <HistoryPages
            page={page}
            pageSize={receipts.data.pageSize}
            total={receipts.data.total}
            onPage={setPage}
          />
        )}
      </div>
    </details>
  );
}
