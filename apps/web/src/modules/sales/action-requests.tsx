"use client";

import type { ReactNode } from "react";
import { Alert, Button } from "@/components/ui/primitives";
import type { ActionRequestRenderer } from "@/platform/assistant/extensions";
import { salesMcpApprovalSummary } from "../../../../../packages/schemas/src/sales-mcp-approval";
import { salesPriceRevisionRenderer } from "./price-revision-request";
import { salesDiscountApprovalRenderer } from "./discount-approval-request";
import { SalesQuantityBasis } from "./sales-position-unit";
import { displaySalesQuantity } from "./sales-position-values";

const copy = {
  en: {
    draft: "Create an order draft",
    delivery: "Book a partial or remaining delivery",
    saveDraft: "Save draft",
    bookDelivery: "Book delivery",
    reject: "Reject",
    invalid:
      "The exact change could not be displayed. Reject this request and ask for a new proposal.",
    draftEffect:
      "Approval saves the reviewed draft once. Release remains a separate decision.",
    deliveryEffect:
      "Approval books this delivery and any required stock movements once.",
    customer: "Customer",
    address: "Order address",
    currency: "Currency",
    version: "Draft version",
    process: "Sales process",
    processVersion: "Profile version",
    totals: "Totals",
    net: "Net total",
    taxAmount: "Tax amount",
    gross: "Gross total",
    discountAmount: "Discount amount",
    setVersion: "Set version",
    noStock: "No stock movement",
    requestedDate: "Promised delivery date",
    order: "Order",
    orderVersion: "Order version",
    orderRevision: "Order revision",
    deliveryDate: "Delivery date",
    destination: "Destination",
    destinations: {
      delivery: "Delivery",
      pickup: "Pickup",
      service: "Service",
    },
    transport: "Transport",
    carrier: "Carrier and service",
    mode: "Transport mode",
    packaging: "Packaging and condition",
    dimensions: "Parcel size and weight",
    positions: "Positions",
    quantity: "Quantity",
    unitNet: "Net unit price",
    effectiveUnitNet: "Net unit price after discount",
    tax: "Tax rate",
    discount: "Discount",
    source: "Inventory source",
    location: "Stock location",
    additional: "Additional stock reservation",
    remaining: "Remaining after delivery",
  },
  de: {
    draft: "Auftragsentwurf anlegen",
    delivery: "Teil- oder Restlieferung buchen",
    saveDraft: "Entwurf speichern",
    bookDelivery: "Lieferung buchen",
    reject: "Ablehnen",
    invalid:
      "Die genaue Änderung konnte nicht angezeigt werden. Lehne die Anfrage ab und lass einen neuen Vorschlag erstellen.",
    draftEffect:
      "Die Freigabe speichert den geprüften Entwurf einmalig. Die Auftragsfreigabe erfolgt separat.",
    deliveryEffect:
      "Die Freigabe bucht diese Lieferung und die erforderlichen Bestandsbewegungen einmalig.",
    customer: "Kunde",
    address: "Auftragsadresse",
    currency: "Währung",
    version: "Entwurfsversion",
    process: "Verkaufsprozess",
    processVersion: "Profilversion",
    totals: "Gesamtbeträge",
    net: "Nettosumme",
    taxAmount: "Steuerbetrag",
    gross: "Bruttosumme",
    discountAmount: "Rabattbetrag",
    setVersion: "Set-Version",
    noStock: "Ohne Bestandsbewegung",
    requestedDate: "Zugesagter Liefertermin",
    order: "Auftrag",
    orderVersion: "Auftragsversion",
    orderRevision: "Auftragsrevision",
    deliveryDate: "Lieferdatum",
    destination: "Bestimmungsort",
    destinations: {
      delivery: "Lieferung",
      pickup: "Abholung",
      service: "Dienstleistung",
    },
    transport: "Transport",
    carrier: "Dienstleister und Versandart",
    mode: "Transportart",
    packaging: "Verpackung und Zustand",
    dimensions: "Paketgröße und Gewicht",
    positions: "Positionen",
    quantity: "Menge",
    unitNet: "Netto-Einzelpreis",
    effectiveUnitNet: "Netto-Einzelpreis nach Rabatt",
    tax: "Steuersatz",
    discount: "Rabatt",
    source: "Bestandsquelle",
    location: "Lagerort",
    additional: "Zusätzliche Bestandsreservierung",
    remaining: "Offen nach Lieferung",
  },
} as const;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const kinds = {
  "sales.mcp.sales_order_draft_propose": "order_draft",
  "sales.mcp.sales_delivery_propose": "delivery",
} as const;

const renderer: ActionRequestRenderer = {
  // The generic inbox must not offer approval if the Sales review is incomplete.
  accepts: () => true,
  component: ({ item, de, pending, decide }) => {
    const locale = de ? "de" : "en";
    const t = copy[locale];
    const parsed = salesMcpApprovalSummary.safeParse(item.summary?.sales);
    const expected = kinds[item.actionType as keyof typeof kinds];
    if (!parsed.success || parsed.data.kind !== expected) {
      return (
        <article className="action-request">
          <Alert kind="error">{t.invalid}</Alert>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => decide("reject")}
          >
            {t.reject}
          </Button>
        </article>
      );
    }
    const approval = parsed.data;
    const rate = new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 2,
    });
    const unit = (line: { unit: string | null }) =>
      line.unit ? ` ${line.unit}` : "";
    const draft = approval.kind === "order_draft";
    return (
      <article className="action-request">
        <h3>{draft ? t.draft : t.delivery}</h3>
        {draft ? (
          <dl className="approval-fields">
            <Field label={t.customer}>{approval.customerName}</Field>
            <Field label={t.address}>
              {[
                [approval.address.street, approval.address.houseNumber]
                  .filter(Boolean)
                  .join(" "),
                approval.address.extra,
                [approval.address.postalCode, approval.address.city].join(" "),
                approval.address.region,
                approval.address.countryCode,
              ]
                .filter(Boolean)
                .join(", ")}
            </Field>
            <Field label={t.currency}>{approval.currency}</Field>
            <Field label={t.version}>{approval.draftVersion}</Field>
            {approval.processProfile && (
              <>
                <Field label={t.process}>{approval.processProfile.label}</Field>
                <Field label={t.processVersion}>
                  {approval.processProfile.configurationVersion}
                </Field>
              </>
            )}
            {approval.promisedDeliveryOn && (
              <Field label={t.requestedDate}>
                {approval.promisedDeliveryOn}
              </Field>
            )}
          </dl>
        ) : (
          <>
            <dl className="approval-fields">
              <Field label={t.order}>{approval.orderReference}</Field>
              <Field label={t.orderVersion}>{approval.orderVersion}</Field>
              <Field label={t.orderRevision}>{approval.orderRevision}</Field>
              <Field label={t.deliveryDate}>{approval.deliveredOn}</Field>
              {approval.destination && (
                <Field label={t.destination}>
                  {t.destinations[approval.destination.kind]} ·{" "}
                  {approval.destination.country}
                </Field>
              )}
            </dl>
            {approval.transport && (
              <section aria-label={t.transport}>
                <h4>{t.transport}</h4>
                <dl className="approval-fields">
                  <Field label={t.carrier}>
                    {approval.transport.carrier} · {approval.transport.service}
                  </Field>
                  <Field label={t.mode}>{approval.transport.mode}</Field>
                  <Field label={t.packaging}>
                    {approval.transport.packaging} ·{" "}
                    {approval.transport.condition}
                  </Field>
                  <Field label={t.dimensions}>
                    {approval.transport.lengthMm} × {approval.transport.widthMm}{" "}
                    × {approval.transport.heightMm} mm ·{" "}
                    {approval.transport.weightGrams} g
                  </Field>
                </dl>
              </section>
            )}
          </>
        )}
        <h4>{t.positions}</h4>
        {draft ? (
          <ol aria-label={t.positions}>
            {approval.lines.map((line) => (
              <li key={line.lineId}>
                <strong className="chat-package-draft">
                  {line.description}
                </strong>
                <dl className="approval-fields">
                  <Field label={t.quantity}>
                    {displaySalesQuantity(line.quantity, locale)}
                    {unit(line)}
                  </Field>
                  <Field label={t.unitNet}>
                    {line.unitNet} {approval.currency}
                  </Field>
                  {line.effectiveUnitNet !== line.unitNet && (
                    <Field label={t.effectiveUnitNet}>
                      {line.effectiveUnitNet} {approval.currency}
                    </Field>
                  )}
                  <Field label={t.tax}>
                    {rate.format(line.taxBasisPoints / 10_000)}
                  </Field>
                  {line.discountBasisPoints > 0 && (
                    <Field label={t.discount}>
                      {rate.format(line.discountBasisPoints / 10_000)}
                    </Field>
                  )}
                  {(line.itemId || line.articleId) && (
                    <Field label={t.source}>
                      {line.itemId || line.articleId}
                    </Field>
                  )}
                  {line.setLocation && (
                    <Field label={t.location}>{line.setLocation}</Field>
                  )}
                  {line.setVersionId && (
                    <Field label={t.setVersion}>{line.setVersionId}</Field>
                  )}
                </dl>
                <SalesQuantityBasis
                  snapshot={line.unitConversion ?? undefined}
                  locale={locale}
                />
              </li>
            ))}
          </ol>
        ) : (
          <ol aria-label={t.positions}>
            {approval.lines.map((line) => (
              <li key={line.lineId}>
                <strong className="chat-package-draft">
                  {line.description}
                </strong>
                <dl className="approval-fields">
                  <Field label={t.quantity}>
                    {displaySalesQuantity(line.quantity, locale)}
                    {unit(line)}
                  </Field>
                  {line.physical ? (
                    <Field label={t.additional}>
                      {displaySalesQuantity(line.additionalReservation, locale)}
                      {unit(line)}
                    </Field>
                  ) : null}
                  <Field label={t.remaining}>
                    {displaySalesQuantity(line.remaining, locale)}
                    {unit(line)}
                  </Field>
                </dl>
                {!line.physical && <p className="panel-note">{t.noStock}</p>}
              </li>
            ))}
          </ol>
        )}
        {draft && (
          <section aria-label={t.totals}>
            <h4>{t.totals}</h4>
            <dl className="approval-fields">
              <Field label={t.net}>
                {approval.totals.net} {approval.currency}
              </Field>
              <Field label={t.taxAmount}>
                {approval.totals.tax} {approval.currency}
              </Field>
              <Field label={t.gross}>
                {approval.totals.gross} {approval.currency}
              </Field>
              <Field label={t.discountAmount}>
                {approval.totals.discount} {approval.currency}
              </Field>
            </dl>
          </section>
        )}
        <p className="panel-note">{draft ? t.draftEffect : t.deliveryEffect}</p>
        <div className="form-actions">
          <Button disabled={pending} onClick={() => decide("approve")}>
            {draft ? t.saveDraft : t.bookDelivery}
          </Button>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => decide("reject")}
          >
            {t.reject}
          </Button>
        </div>
      </article>
    );
  },
};

export const salesActionRequests = {
  "sales.discount_approval": salesDiscountApprovalRenderer,
  "sales.mcp.sales_price_revision_propose": salesPriceRevisionRenderer,
  "sales.mcp.sales_order_draft_propose": renderer,
  "sales.mcp.sales_delivery_propose": renderer,
};
