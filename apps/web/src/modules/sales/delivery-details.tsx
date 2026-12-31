"use client";

import { useState } from "react";
import { useResource } from "@/lib/api";
import { financePath } from "./api";
import { Textarea } from "@/components/ui/primitives";
import {
  SALES_DELIVERY_TEXT_LIMIT,
  type SalesDeliveryDetails,
  type SalesDeliverySelection,
  type SalesShippingMethod,
  type SalesShippingMethodOptionsView,
} from "../../../../../packages/schemas/src/sales-delivery-details";
import type { Localize } from "./offer-suggestions";

export const deliveryFields = [
  ["deliveryTerms", "Lieferbedingungen", "Delivery terms"],
  [
    "dispatchInstructions",
    "Interne Versandhinweise",
    "Internal dispatch instructions",
  ],
] as const;

export function ShippingMethodChoice({
  projectId, method, value, defaultId, disabled, onChange, L,
}: {
  projectId: string;
  method?: SalesShippingMethod | null;
  value?: string;
  defaultId?: string | null;
  disabled?: boolean;
  onChange?: (id: string) => void;
  L: Localize;
}) {
  const options = useResource<SalesShippingMethodOptionsView>(
    financePath(projectId) + "/sales/shipping-method-options",
  );
  return (
    <label>
      {L("Versandart", "Shipping method")}
      <select
        className="input"
        name="shippingMethodId"
        disabled={disabled}
        value={value}
        defaultValue={value === undefined ? (defaultId === undefined ? method?.id ?? "" : defaultId ?? "") : undefined}
        onChange={onChange ? (event) => onChange(event.currentTarget.value) : undefined}
      >
        <option value="">{L("Keine Versandart", "No shipping method")}</option>
        {method && !options.data?.items?.some(({ id }) => id === method.id) && (
          <option value={method.id}>{method.name}</option>
        )}
        {options.data?.items?.map(({ id, name }) => (
          <option value={id} key={id}>{name}</option>
        ))}
      </select>
      {options.error && (
        <span role="status">{L("Versandarten konnten nicht geladen werden.", "Shipping methods could not be loaded.")}</span>
      )}
    </label>
  );
}

export function DeliveryDetailsReadout({
  details,
  L,
}: {
  details?: SalesDeliveryDetails | null;
  L: Localize;
}) {
  if (!details || (!details.shippingMethod && !deliveryFields.some(([key]) => details[key]))) return null;
  return (
    <dl className="record-detail grid min-w-0 gap-ods-8">
      {details.shippingMethod && <div><dt>{L("Versandart", "Shipping method")}</dt><dd>{details.shippingMethod.name}</dd></div>}
      {deliveryFields.map(([key, de, en]) =>
        details[key] ? (
          <div className="min-w-0" key={key}>
            <dt>{L(de, en)}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {details[key]}
            </dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

export type DeliveryFieldDraft = {
  mode: string;
  text: string;
};

export function DeliverySelectionField({
  name,
  label,
  inherited,
  previous,
  L,
  value,
  onChange,
}: {
  name: (typeof deliveryFields)[number][0];
  label: string;
  inherited: string | null | undefined;
  previous: boolean;
  L: Localize;
  value?: DeliveryFieldDraft;
  onChange?: (draft: DeliveryFieldDraft) => void;
}) {
  const [local, setLocal] = useState<DeliveryFieldDraft>({
    mode: "inherit",
    text: "",
  });
  const { mode, text } = value ?? local;
  const change = onChange ?? setLocal;
  return (
    <div className="grid min-w-0 gap-ods-8">
      <label>
        {label}
        <select
          className="input"
          name={`${name}Mode`}
          value={mode}
          onChange={(event) =>
            change({ mode: event.currentTarget.value, text })
          }
        >
          <option value="inherit">
            {previous
              ? L("Aus vorheriger Fassung", "Use previous revision")
              : L("Aus Kundenvorgabe", "Use customer default")}
          </option>
          <option value="none">{L("Ohne Eintrag", "No entry")}</option>
          <option value="custom">
            {L("Für diesen Beleg ändern", "Override for this document")}
          </option>
        </select>
      </label>
      {mode === "inherit" && inherited && (
        <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {inherited}
        </p>
      )}
      {mode === "custom" && (
        <label>
          {name === "deliveryTerms"
            ? L("Text für Lieferbedingungen", "Delivery terms text")
            : L(
                "Text für interne Versandhinweise",
                "Internal dispatch instructions text",
              )}
          <Textarea
            required
            rows={3}
            name={name}
            value={text}
            maxLength={SALES_DELIVERY_TEXT_LIMIT}
            onChange={(event) =>
              change({ mode, text: event.currentTarget.value })
            }
          />
        </label>
      )}
    </div>
  );
}

export function deliverySelectionFromForm(
  form: FormData,
): SalesDeliverySelection {
  const method = form.get("shippingMethodId");
  const selection: SalesDeliverySelection = typeof method === "string" ? { shippingMethodId: method || null } : {};
  for (const [key] of deliveryFields) {
    const mode = form.get(`${key}Mode`);
    if (mode === "none") selection[key] = null;
    if (mode === "custom") selection[key] = String(form.get(key) ?? "").trim();
  }
  return selection;
}
