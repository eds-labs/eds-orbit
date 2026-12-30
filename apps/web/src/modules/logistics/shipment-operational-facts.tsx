"use client";

import type { z } from "zod";
import type { shipmentCostView } from "../../../../../packages/schemas/src/logistics-shipment-costs";

import { post } from "@/lib/api";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import {
  actualShippingCostExponent,
  actualShippingCurrencyCodes,
} from "../../../../../packages/schemas/src/logistics-actual-cost";
import { shippingCurrencyOptions } from "./shipping-currencies";

export type ShipmentCosts = z.infer<typeof shipmentCostView>;

type Localize = (de: string, en: string) => string;

export type ActualShippingCost = {
  minorAmount: number;
  currency: string;
  minorUnitExponent: number;
};

export function ActualCost({
  cost,
  L,
}: {
  cost: ActualShippingCost;
  L: Localize;
}) {
  const number = new Intl.NumberFormat(L("de-DE", "en-GB"), {
    style: "currency",
    currency: cost.currency,
    currencyDisplay: "code",
    minimumFractionDigits: cost.minorUnitExponent,
    maximumFractionDigits: cost.minorUnitExponent,
  });
  return (
    <p>
      {L("Tatsächliche Versandkosten", "Actual shipping cost")} ·{" "}
      {number.format(cost.minorAmount / 10 ** cost.minorUnitExponent)}
    </p>
  );
}

export function ShipmentCostFacts({ cost, L }: { cost: ShipmentCosts; L: Localize }) {
  const values = [
    [L("Kalkulierte Transportkosten", "Estimated transport cost"), cost.estimate?.total == null
      ? null : `${cost.estimate.total} ${cost.estimate.currency}`],
    [L("Verpackungskosten", "Packaging cost"), cost.packaging
      ? `${cost.packaging.amount} ${cost.packaging.currency}` : null],
    [L("Abweichung der Transportkosten", "Transport cost variance"), cost.transportVariance
      ? `${cost.transportVariance.amount} ${cost.transportVariance.currency}` : null],
  ];
  return <dl className="work-stack">
    {values.map(([label, amount]) => <div key={label}>
      <dt>{label}</dt>
      <dd>{amount ?? L("Nicht verfügbar", "Unavailable")}</dd>
    </div>)}
  </dl>;
}

export function actualCostFields(L: Localize, currencies?: readonly string[]): ActionField[] {
  const preferred = (currencies ?? []).filter((code) => actualShippingCostExponent(code) !== null);
  const supported = [...new Set([...preferred, ...actualShippingCurrencyCodes])];
  return [
    {
      name: "actualAmount",
      label: L("Tatsächlicher Betrag", "Actual cost amount"),
      required: false,
    },
    {
      name: "actualCurrency",
      label: L("Währung der tatsächlichen Kosten", "Actual cost currency"),
      required: false,
      options: shippingCurrencyOptions(supported, undefined, L),
    },
    {
      name: "actualCostBasis",
      label: L("Preisbasis der tatsächlichen Kosten", "Actual cost price basis"),
      required: false,
      options: [
        { value: "", label: L("Unbekannt", "Unknown") },
        { value: "net", label: L("Netto", "Net") },
        { value: "gross", label: L("Brutto", "Gross") },
      ],
    },
  ];
}

export function actualCostFromForm(form: FormData, L: Localize): {
  actualCost?: Pick<ActualShippingCost, "minorAmount" | "currency">;
  actualCostBasis?: "net" | "gross";
} {
  const amount = formText(form, "actualAmount").trim().replace(",", ".");
  const currency = formText(form, "actualCurrency").trim().toUpperCase();
  if (!amount && !currency) return {};
  const exponent = actualShippingCostExponent(currency);
  const match = /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(amount);
  const fractional = match?.[2] ?? "";
  if (exponent === null || !match || fractional.length > exponent)
    throw new Error(
      L(
        "Gib Betrag und Währung mit gültigen Nachkommastellen ein.",
        "Enter an amount and currency with valid decimal precision.",
      ),
    );
  const value =
    BigInt(match[1]!) * 10n ** BigInt(exponent) +
    BigInt(fractional.padEnd(exponent, "0") || "0");
  if (value > 2_147_483_647n)
    throw new Error(
      L("Der Betrag ist zu hoch.", "The amount exceeds the supported limit."),
    );
  const basis = formText(form, "actualCostBasis");
  return {
    actualCost: { minorAmount: Number(value), currency },
    ...((basis === "net" || basis === "gross") && { actualCostBasis: basis }),
  };
}

export function ManualTrackingAction({
  path,
  trackingNumber,
  onChanged,
  L,
}: {
  path: string;
  trackingNumber: string;
  onChanged: () => void;
  L: Localize;
}) {
  return (
    <details>
      <summary>
        {L(
          "Externe Trackingmeldung erfassen",
          "Record external tracking event",
        )}
      </summary>
      <ActionForm
        title={L("Trackingmeldung erfassen", "Record tracking event")}
        submit={L("Trackingmeldung speichern", "Save tracking event")}
        fields={[
          {
            name: "state",
            label: L("Trackingstatus", "Tracking status"),
            options: [
              { value: "in_transit", label: L("Unterwegs", "In transit") },
              {
                value: "out_for_delivery",
                label: L("In Zustellung", "Out for delivery"),
              },
              { value: "delivered", label: L("Zugestellt", "Delivered") },
            ],
          },
          {
            name: "occurredAt",
            label: L("Ereigniszeit (Ortszeit)", "Event time (local time)"),
            type: "datetime-local",
            required: false,
          },
        ]}
        onSubmit={async (form, key, requestedAt) => {
          const time = formText(form, "occurredAt");
          await post(path + "/tracking/events", {
            externalKey: key,
            state: formText(form, "state"),
            occurredAt: time ? new Date(time).toISOString() : requestedAt,
            trackingNumber,
          });
          onChanged();
        }}
      />
    </details>
  );
}
