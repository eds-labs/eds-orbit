"use client";

import { useState } from "react";
import { Input } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useDocumentVisible } from "@/lib/use-document-visible";
import type { CustomerConditionOptions } from "../../../../../packages/schemas/src/sales-customer-conditions";
import type { Localize } from "./offer-suggestions";

export function PaymentConditionChoice({
  projectId,
  kind,
  label,
  value,
  change,
  savedName,
  L,
}: {
  projectId: string;
  kind: "method" | "term";
  label: string;
  value: string;
  change?: (value: string, name?: string) => void;
  savedName?: string;
  L: Localize;
}) {
  const [query, setQuery] = useState("");
  const visible = useDocumentVisible();
  const input = new URLSearchParams({ kind, ...(query ? { q: query } : {}) });
  if (value) input.set("currentId", value);
  const path = `/projects/${projectId}/sales/customer-condition-options?${input}`;
  const result = useResource<CustomerConditionOptions>(
    visible && (change || value) ? path : null,
  );
  const payment =
    visible && result.path === path && !result.error
      ? result.data?.payment
      : null;
  const items = payment?.items ?? [];
  const current = payment?.current?.id === value ? payment.current : null;
  const currentLabel = savedName ?? (current
    ? `${current.name} (${current.code})`
    : L("Gespeicherte Auswahl", "Saved selection"));
  const unavailable = L("In Finance nicht verfügbar", "Unavailable in Finance");
  const noSelection = L("Keine", "None");

  if (!change) {
    return (
      <div>
        <dt>{label}</dt>
        <dd>
          {value
            ? `${currentLabel}${current ? "" : ` · ${unavailable}`}`
            : noSelection}
        </dd>
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <label className="grid gap-1">
        {label}
        <select
          className="input"
          value={value}
          name={`payment-${kind}`}
          onChange={(event) => {
            const id = event.currentTarget.value;
            change(id, items.find((item) => item.id === id)?.name);
          }}
        >
          <option value="">{noSelection}</option>
          {value && !items.some((item) => item.id === value) && (
            <option value={value} disabled={!current}>
              {currentLabel}
              {current ? "" : ` · ${unavailable}`}
            </option>
          )}
          {items.map((item) => (
            <option value={item.id} key={item.id}>
              {item.name} ({item.code})
            </option>
          ))}
        </select>
      </label>
      {(payment?.hasMore || query) && (
        <label className="grid gap-1">
          {kind === "method"
            ? L("Zahlungsarten filtern", "Filter payment methods")
            : L("Zahlungsbedingungen filtern", "Filter payment terms")}
          <Input
            type="search"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
      )}
      {!result.loading && !payment && <small>{unavailable}</small>}
    </div>
  );
}
