"use client";

import { useState } from "react";
import { Textarea } from "@/components/ui/primitives";
import {
  SALES_DELIVERY_TEXT_LIMIT,
  type SalesDeliveryDetails,
  type SalesDeliverySelection,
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

export function DeliveryDetailsReadout({
  details,
  L,
}: {
  details?: SalesDeliveryDetails | null;
  L: Localize;
}) {
  if (!details || !deliveryFields.some(([key]) => details[key])) return null;
  return (
    <dl className="record-detail grid min-w-0 gap-2">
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
  name: keyof SalesDeliveryDetails;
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
    <div className="grid min-w-0 gap-2">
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
  const selection: SalesDeliverySelection = {};
  for (const [key] of deliveryFields) {
    const mode = form.get(`${key}Mode`);
    if (mode === "none") selection[key] = null;
    if (mode === "custom") selection[key] = String(form.get(key) ?? "").trim();
  }
  return selection;
}
