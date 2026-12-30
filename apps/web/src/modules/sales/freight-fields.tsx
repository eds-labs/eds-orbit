"use client";

import { Alert, Button, Input, Select } from "@/components/ui/primitives";
import type { SalesFreightReview } from "../../../../../packages/schemas/src/sales-shipping-agreement";
import type { FreightValues } from "./freight-values";
import type { Localize } from "./offer-suggestions";

export function FreightFields({
  id,
  value,
  currency,
  override,
  disabled,
  change,
  L,
}: {
  id: string;
  value: FreightValues;
  currency: string;
  override: boolean;
  disabled?: boolean;
  change: (value: FreightValues) => void;
  L: Localize;
}) {
  const edit = (patch: Partial<FreightValues>) =>
    change({ ...value, ...patch });
  return (
    <fieldset className="work-stack" disabled={disabled}>
      <legend>{L("Versandkosten", "Shipping charges")}</legend>
      <label htmlFor={`${id}-packages`}>
        {L("Bestätigte Paketanzahl", "Confirmed parcel count")}
        <Input
          id={`${id}-packages`}
          type="number"
          min={1}
          max={500}
          value={value.packages}
          onChange={(event) => edit({ packages: event.currentTarget.value })}
        />
      </label>
      {(override || value.amount) && (
        <label htmlFor={`${id}-amount`}>
          {L("Vereinbarte Versandkosten", "Agreed shipping charge")} ({currency}
          )
          <Input
            id={`${id}-amount`}
            inputMode="decimal"
            disabled={!override}
            value={value.amount}
            onChange={(event) => edit({ amount: event.currentTarget.value })}
          />
        </label>
      )}
      {value.amount && (
        <>
          <label htmlFor={`${id}-basis`}>
            {L("Preisbasis", "Price basis")}
            <Select
              id={`${id}-basis`}
              value={value.basis}
              disabled={!override}
              onChange={(event) =>
                edit({
                  basis:
                    event.currentTarget.value === "gross" ? "gross" : "net",
                })
              }
            >
              <option value="net">{L("Netto", "Net")}</option>
              <option value="gross">{L("Brutto", "Gross")}</option>
            </Select>
          </label>
          <label htmlFor={`${id}-reason`}>
            {L(
              "Grund für die Preisvereinbarung",
              "Reason for the agreed charge",
            )}
            <Input
              id={`${id}-reason`}
              maxLength={500}
              disabled={!override}
              value={value.reason}
              onChange={(event) => edit({ reason: event.currentTarget.value })}
            />
          </label>
        </>
      )}
      {override && (
        <div className="work-stack">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => edit({ amount: "0", basis: "net" })}
          >
            {L("Kostenlosen Versand vereinbaren", "Agree free shipping")}
          </Button>
          {value.amount && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => edit({ amount: "", reason: "", basis: "net" })}
            >
              {L("Tarif verwenden", "Use tariff")}
            </Button>
          )}
        </div>
      )}
    </fieldset>
  );
}

export function FreightAmounts({
  amounts,
  currency,
  L,
}: {
  amounts: NonNullable<SalesFreightReview["amounts"]>;
  currency: string;
  L: Localize;
}) {
  return (
    <dl className="record-detail">
      <div>
        <dt>{L("Netto", "Net")}</dt>
        <dd>
          {amounts.net} {currency}
        </dd>
      </div>
      <div>
        <dt>{L("Steuer", "Tax")}</dt>
        <dd>
          {amounts.tax} {currency}
        </dd>
      </div>
      <div>
        <dt>{L("Brutto", "Gross")}</dt>
        <dd>
          {amounts.gross} {currency}
        </dd>
      </div>
    </dl>
  );
}

export function FreightReadout({
  freight,
  L,
}: {
  freight: SalesFreightReview;
  L: Localize;
}) {
  const { currency, amounts, agreement } = freight;
  const quote = agreement?.calculation.quote;
  const context = agreement?.calculation.context;
  return (
    <div className="work-stack">
      {amounts ? (
        <FreightAmounts amounts={amounts} currency={currency} L={L} />
      ) : agreement ? (
        <Alert kind="warning">
          {L(
            "Die Versandkosten müssen geprüft werden.",
            "Shipping charges require review.",
          )}
        </Alert>
      ) : (
        <p>
          {L(
            "Für diese Versandart wurde kein Preis berechnet.",
            "No charge was calculated for this shipping method.",
          )}
        </p>
      )}
      {agreement && (
        <details>
          <summary>
            {L(
              "Berechnungsgrundlage und Tarifregeln",
              "Calculation basis and tariff rules",
            )}
          </summary>
          <dl className="record-detail">
            <div>
              <dt>{L("Preisquelle", "Price source")}</dt>
              <dd>
                {agreement.source === "manual"
                  ? L("Manuelle Vereinbarung", "Manual agreement")
                  : agreement.source === "external"
                    ? L("Verkaufskanal", "Sales channel")
                    : L("Versandtarif", "Shipping tariff")}
              </dd>
            </div>
            {context?.orderValue?.net != null && (
              <div>
                <dt>{L("Warenwert", "Goods value")}</dt>
                <dd>
                  {context.orderValue.net} {context.orderValue.currency}
                </dd>
              </div>
            )}
            {context?.country && (
              <div>
                <dt>{L("Lieferziel", "Destination")}</dt>
                <dd>
                  {context.country}
                  {context.postalCode && " " + context.postalCode}
                </dd>
              </div>
            )}
            {context?.weightGrams != null && (
              <div>
                <dt>{L("Gewicht", "Weight")}</dt>
                <dd>{context.weightGrams} g</dd>
              </div>
            )}
            {agreement.packageCount !== null && (
              <div>
                <dt>{L("Bestätigte Paketanzahl", "Confirmed parcel count")}</dt>
                <dd>{agreement.packageCount}</dd>
              </div>
            )}
            {quote?.version != null && (
              <div>
                <dt>{L("Tarifversion", "Tariff version")}</dt>
                <dd>{quote.version}</dd>
              </div>
            )}
            {agreement.reason && (
              <div>
                <dt>{L("Begründung", "Reason")}</dt>
                <dd>{agreement.reason}</dd>
              </div>
            )}
          </dl>
          {agreement.tax?.status === "resolved" &&
            agreement.tax.groups.length > 1 && (
              <ul>
                {agreement.tax.groups.map((group) => (
                  <li key={group.key}>
                    {group.net} {currency} {L("netto bei", "net at")}{" "}
                    {group.basisPoints / 100} % {L("USt.", "VAT")}
                  </li>
                ))}
              </ul>
            )}
          {quote?.parts.length ? (
            <ul>
              {quote.parts.map((part, index) => (
                <li key={`${part.revisionId ?? part.kind}-${index}`}>
                  {part.name ?? L("Grundpreis", "Base price")} · {part.amount}{" "}
                  {currency}
                </li>
              ))}
            </ul>
          ) : null}
        </details>
      )}
    </div>
  );
}
