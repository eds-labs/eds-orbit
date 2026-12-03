"use client";

import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import type { PurchaseOrder } from "../../../../../packages/schemas/src/purchasing-orders";
import type {
  CreateSupplierReturn,
  SupplierReturnPage,
} from "../../../../../packages/schemas/src/purchasing-returns";
import {
  formQuantity,
  formText,
  PurchaseQuantityAction,
  purchaseQuantityText,
  QuantityInput,
} from "./purchase-quantity-action";
import { ApproveReplacementAction } from "./purchase-replacement-actions";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

type OrderLine = PurchaseOrder["lines"][number];
type Returnable = { quantity: string; stockQuantity: number };

export function SupplierReturnAction({
  path,
  receiptLineId,
  line,
  disabled,
  onPending,
  onCommitted,
}: {
  path: string;
  receiptLineId: string;
  line: OrderLine;
  disabled: boolean;
  onPending: (pending: boolean) => void;
  onCommitted: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [opened, setOpened] = useState(false);
  const options = useScopedResource<Returnable>(
    opened ? `${path}/receipt-lines/${receiptLineId}/returnable` : null,
  );
  const unit = line.price.unitCode;

  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        {L("Lieferantenretoure erfassen", "Create supplier return")}
      </summary>
      <div className={styles.stack}>
        {options.loading && (
          <Loading
            label={L("Rückgabemenge lädt …", "Loading returnable quantity…")}
          />
        )}
        {options.error && (
          <Alert kind="error">{purchasingError(options.error, locale)}</Alert>
        )}
        {options.data && (
          <span>
            {L("Noch rückgabefähig", "Returnable quantity")}{" "}
            {purchaseQuantityText(options.data.quantity, locale)} {unit}
          </span>
        )}
        {opened && (
          <PurchaseQuantityAction<Omit<CreateSupplierReturn, "requestId">>
            path={`${path}/returns`}
            entry={receiptLineId}
            action={L("Retoure buchen", "Post supplier return")}
            disabled={disabled || options.loading || Boolean(options.error)}
            unavailable={options.data?.stockQuantity === 0 || !options.data}
            onPending={onPending}
            onCommitted={() => {
              options.refresh();
              onCommitted();
            }}
            recoveryPath={(requestId) => `${path}/returns/${requestId}`}
            makeBody={(body) => ({
              reason: formText(body, "reason"),
              destinationCountry: formText(body, "country").toUpperCase(),
              lines: [
                {
                  sourceReceiptLineId: receiptLineId,
                  quantity: formQuantity(body),
                },
              ],
            })}
          >
            <QuantityInput
              label={L("Retourenmenge", "Return quantity")}
              unit={unit}
            />
            <label className={styles.field}>
              {L("Zielland der Retoure", "Return destination country code")}
              <Input
                name="country"
                required
                maxLength={2}
                pattern="[A-Za-z]{2}"
              />
            </label>
            <label className={styles.field}>
              {L("Retourengrund", "Return reason")}
              <Textarea name="reason" required maxLength={500} rows={2} />
            </label>
          </PurchaseQuantityAction>
        )}
      </div>
    </details>
  );
}

export function SupplierReturnHistory({
  path,
  lines,
  revision,
  canApproveReplacement,
  disabled,
  onPending,
  onApprovedReplacement,
}: {
  path: string;
  lines: Map<string, OrderLine>;
  revision: number;
  canApproveReplacement: boolean;
  disabled: boolean;
  onPending: (pending: boolean) => void;
  onApprovedReplacement: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState(false);
  const returns = useScopedResource<SupplierReturnPage>(
    opened ? `${path}/returns?page=${page}` : null,
  );
  const refresh = returns.refresh;
  useEffect(() => {
    if (revision) refresh();
  }, [revision, refresh]);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>{L("Lieferantenretouren", "Supplier returns")}</summary>
      <div className={styles.stack}>
        {opened && returns.loading && (
          <Loading label={L("Lädt …", "Loading…")} />
        )}
        {returns.error && (
          <Alert kind="error">{purchasingError(returns.error, locale)}</Alert>
        )}
        {returns.data?.total === 0 && (
          <Empty
            title={L("Keine Lieferantenretouren", "No supplier returns")}
          />
        )}
        {!!returns.data?.items.length && (
          <ul className={styles.sourceList}>
            {returns.data.items.map((row) => (
              <li key={row.id} className={styles.sourceRow}>
                <span>
                  <time dateTime={row.returnedAt}>
                    {new Date(row.returnedAt).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                  {" · "}
                  {row.destinationCountry} · {row.reason}
                </span>
                {row.lines.map((line) => {
                  const ordered = lines.get(line.orderLineId);
                  return (
                    <div className={styles.receiptLine} key={line.id}>
                      <span>
                        {ordered?.articleName} ·{" "}
                        {purchaseQuantityText(line.quantity, locale)}{" "}
                        {ordered?.price.unitCode}
                      </span>
                      {canApproveReplacement && ordered && (
                        <ApproveReplacementAction
                          path={path}
                          returnLineId={line.id}
                          unit={ordered.price.unitCode}
                          disabled={disabled}
                          onPending={onPending}
                          onApproved={onApprovedReplacement}
                        />
                      )}
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        )}
        {returns.data && returns.data.total > returns.data.pageSize && (
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              {L("Zurück", "Previous")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={page * returns.data.pageSize >= returns.data.total}
              onClick={() => setPage(page + 1)}
            >
              {L("Weiter", "Next")}
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}
