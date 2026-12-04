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
import { ApiError } from "@/lib/api";
import type { SupplierReturnAddressOptions } from "../../../../../packages/schemas/src/purchasing-supplier-document";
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
import { SupplierAddressBlock } from "./supplier-document";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

type OrderLine = PurchaseOrder["lines"][number];
type Returnable = { quantity: string; stockQuantity: number };
type ReturnAddress = SupplierReturnAddressOptions["addresses"][number];
type ReturnSelection = { partnerVersion: number; address: ReturnAddress };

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
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<ReturnSelection | null>(null);
  const returnAddresses = useScopedResource<SupplierReturnAddressOptions>(
    opened && options.data?.stockQuantity
      ? path + "/return-addresses?" + new URLSearchParams({ q: query.trim() })
      : null,
  );
  const directory = returnAddresses.data;
  const destination = selection?.address;
  const addressOptions = directory?.addresses ?? [];
  const visibleAddresses =
    destination && !addressOptions.some(({ id }) => id === destination.id)
      ? [destination, ...addressOptions]
      : addressOptions;
  const addressChanged = Boolean(
    selection &&
    directory &&
    selection.partnerVersion !== directory.partnerVersion,
  );
  const addressAccessDenied =
    returnAddresses.error instanceof ApiError &&
    [401, 403, 404].includes(returnAddresses.error.status);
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
              setSelection(null);
              options.refresh();
              onCommitted();
            }}
            recoveryPath={(requestId) => `${path}/returns/${requestId}`}
            makeBody={(body) => ({
              reason: formText(body, "reason"),
              destinationCountry:
                destination?.countryCode ||
                formText(body, "country").toUpperCase(),
              ...(selection && {
                destinationAddress: {
                  expectedPartnerVersion: selection.partnerVersion,
                  addressId: selection.address.id,
                },
              }),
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
            {(directory || destination || query) && !addressAccessDenied && (
              <>
                {(directory?.hasMore || query) && (
                  <label className={styles.field}>
                    {L(
                      "Retourenadressen filtern",
                      "Filter supplier return addresses",
                    )}
                    <Input
                      type="search"
                      maxLength={120}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                )}
                {!!visibleAddresses.length && (
                  <label className={styles.field}>
                    {L(
                      "Retourenadresse des Lieferanten",
                      "Supplier return address",
                    )}
                    <select
                      className="input"
                      value={destination?.id ?? ""}
                      onChange={(event) => {
                        const address = visibleAddresses.find(
                          ({ id }) => id === event.target.value,
                        );
                        if (!address) setSelection(null);
                        else if (directory)
                          setSelection({
                            partnerVersion: directory.partnerVersion,
                            address,
                          });
                      }}
                    >
                      <option value="">
                        {L(
                          "Nur Zielland eingeben",
                          "Enter destination country only",
                        )}
                      </option>
                      {visibleAddresses.map((address) => (
                        <option key={address.id} value={address.id}>
                          {[address.label, address.street, address.city]
                            .filter(Boolean)
                            .join(" · ")}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            {addressChanged && (
              <Alert kind="error">
                {L(
                  "Die Retourenadresse wurde geändert. Lade die Adressen und wähle erneut.",
                  "The return address changed. Refresh the addresses and choose again.",
                )}
              </Alert>
            )}
            {returnAddresses.error && !addressAccessDenied && (
              <Alert kind="error">
                {purchasingError(returnAddresses.error, locale)}
              </Alert>
            )}
            {selection && (
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setSelection(null);
                    returnAddresses.refresh();
                  }}
                >
                  {L(
                    "Retourenadressen neu laden",
                    "Refresh supplier return addresses",
                  )}
                </Button>
              </div>
            )}
            <label className={styles.field}>
              {L("Zielland der Retoure", "Return destination country code")}
              {destination ? (
                <Input value={destination.countryCode} readOnly />
              ) : (
                <Input
                  name="country"
                  required
                  maxLength={2}
                  pattern="[A-Za-z]{2}"
                />
              )}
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
                {row.destinationAddress && (
                  <div>
                    <strong>
                      {L(
                        "Gespeicherte Retourenadresse",
                        "Saved supplier return address",
                      )}
                    </strong>
                    <br />
                    <SupplierAddressBlock
                      address={row.destinationAddress.address}
                    />
                  </div>
                )}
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
