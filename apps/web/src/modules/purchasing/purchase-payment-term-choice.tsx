"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  SupplierPaymentMethodOptionsView,
  SupplierPaymentTermOptionsView,
} from "../../../../../packages/schemas/src/purchasing-payment-terms";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

const inheritValue = "inherit";
type PaymentKind = "term" | "method";

export function usePurchasePaymentTerms({
  base,
  supplierId,
  currentId,
  on,
  enabled = true,
  kind = "term",
}: {
  base: string;
  supplierId: string;
  currentId?: string | null;
  on?: string;
  enabled?: boolean;
  kind?: PaymentKind;
}) {
  const [query, setQuery] = useState("");
  const input = new URLSearchParams();
  if (query.trim()) input.set("q", query.trim());
  if (currentId) input.set("currentId", currentId);
  if (on) input.set("on", on);
  const search = input.toString();
  const result = useScopedResource<
    SupplierPaymentTermOptionsView | SupplierPaymentMethodOptionsView
  >(
    enabled && supplierId
      ? `${base}/suppliers/${supplierId}/payment-${kind}-options${search ? `?${search}` : ""}`
      : null,
  );
  const data = result.data
    ? {
        defaultPaymentTermId: null,
        defaultPaymentMethodId: null,
        ...result.data,
      }
    : null;
  const defaultId =
    kind === "method"
      ? data?.defaultPaymentMethodId
      : data?.defaultPaymentTermId;
  return { ...result, data, defaultId, query, setQuery };
}

export function PurchasePaymentTermChoice({
  label: fieldLabel,
  value,
  change,
  options,
  locale,
  allowInheritance = false,
  disabled = false,
  kind = "term",
}: {
  label: string;
  value: string | null | undefined;
  change?: (value: string | null | undefined) => void;
  options: ReturnType<typeof usePurchasePaymentTerms>;
  locale: Locale;
  allowInheritance?: boolean;
  disabled?: boolean;
  kind?: PaymentKind;
}) {
  const L = label(locale);
  const statusId = useId();
  const { data, defaultId, loading, error, query, setQuery } = options;
  const payment = data?.payment;
  const items = payment?.items ?? [];
  const selected = (id: string | null | undefined) =>
    payment?.current?.id === id && payment?.current
      ? payment.current
      : items.find((item) => item.id === id);
  const current = selected(value);
  const inherited = selected(defaultId);
  const labelFor = (item: { name: string; code: string }) =>
    `${item.name} (${item.code})`;
  const unavailable = L("In Finance nicht verfügbar", "Unavailable in Finance");
  const method = kind === "method";
  const emptyLabel = allowInheritance
    ? method
      ? L("Ohne Zahlungsart", "No payment method")
      : L("Ohne Zahlungsziel", "No payment term")
    : L("Nicht festgelegt", "Not set");
  const configured = method
    ? L("Gespeicherte Zahlungsart", "Saved payment method")
    : L("Gespeichertes Zahlungsziel", "Saved payment term");
  const savedLabel =
    loading || error ? configured : `${configured} · ${unavailable}`;
  const supplierDefault = L("Lieferantenstandard", "Supplier default");
  const inheritedChecked =
    defaultId && (payment === null || value == null || value === defaultId);
  const inheritLabel = inherited
    ? `${supplierDefault}: ${labelFor(inherited)}`
    : inheritedChecked
      ? `${supplierDefault} · ${unavailable}`
      : supplierDefault;
  const status = error
    ? purchasingError(error, locale)
    : loading
      ? method
        ? L("Zahlungsarten werden geladen …", "Loading payment methods…")
        : L("Zahlungsziele werden geladen …", "Loading payment terms…")
      : data?.payment === null
        ? unavailable
        : null;

  if (!change) {
    return (
      <div className={styles.field}>
        <span className="field-label">{fieldLabel}</span>
        <span>
          {current ? labelFor(current) : value ? configured : emptyLabel}
        </span>
      </div>
    );
  }

  return (
    <div className={styles.field}>
      <label className={styles.field}>
        <span className="field-label">{fieldLabel}</span>
        <select
          className={`input ${styles.paymentChoice}`}
          disabled={disabled}
          value={
            value ??
            (value === undefined && allowInheritance ? inheritValue : "")
          }
          aria-describedby={status ? statusId : undefined}
          onChange={(event) => {
            const next = event.currentTarget.value;
            change(next === inheritValue ? undefined : next || null);
          }}
        >
          {allowInheritance && (
            <option value={inheritValue}>{inheritLabel}</option>
          )}
          <option value="">{emptyLabel}</option>
          {value && !items.some((item) => item.id === value) && (
            <option value={value} disabled={!current}>
              {current ? labelFor(current) : savedLabel}
            </option>
          )}
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {labelFor(item)}
            </option>
          ))}
        </select>
      </label>
      {(payment?.hasMore || query) && (
        <label className={styles.field}>
          <span className="field-label">
            {method
              ? L("Zahlungsarten filtern", "Filter payment methods")
              : L("Zahlungsziele filtern", "Filter payment terms")}
          </span>
          <Input
            type="search"
            disabled={disabled}
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
      )}
      {status && (
        <small id={statusId} role={error ? "alert" : "status"}>
          {status}
        </small>
      )}
    </div>
  );
}
