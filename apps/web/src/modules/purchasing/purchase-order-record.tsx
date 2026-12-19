"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useModuleAccess } from "@/platform/ui/module-access";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import type { IsoWeekday } from "../../../../../packages/schemas/src/purchasing-delivery-days";
import type { PurchaseOrder } from "../../../../../packages/schemas/src/purchasing-orders";
import type { PurchaseOrderAmounts } from "../../../../../packages/schemas/src/purchasing-order-minimum";
import type { PurchaseOrderAgreement } from "../../../../../packages/schemas/src/purchasing-supplier-agreement";
import { deliveryWeekdayList } from "./delivery-weekday-labels";
import { DeliveryTermFields } from "./delivery-terms";
import { label } from "./requests";
import { SupplierDocumentSnapshotFields } from "./supplier-document";
import { appliedSupplierDiscount } from "@/components/erp/supplier-price-conditions";
import styles from "./purchase-order-workspace.module.css";
import supplierStyles from "./supplier-workspace.module.css";

export function orderStatusLabel(
  status: PurchaseOrder["status"],
  locale: Locale,
) {
  const L = label(locale);
  return {
    open: L("Offen", "Open"),
    partial: L("Teilweise erhalten", "Partially received"),
    completed: L("Vollständig erhalten", "Completed"),
    cancelled: L("Storniert", "Cancelled"),
  }[status];
}

export function OrderStatus({
  status,
  locale,
}: {
  status: PurchaseOrder["status"];
  locale: Locale;
}) {
  const tone = {
    open: "blue",
    partial: "warning",
    completed: "success",
    cancelled: "neutral",
  } as const;
  return <Badge tone={tone[status]}>{orderStatusLabel(status, locale)}</Badge>;
}

export function orderDate(value: string | null, locale: Locale) {
  return value
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(value))
    : "—";
}

function quantity(value: string, locale: Locale) {
  const result = value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return locale === "de" ? result.replace(".", ",") : result;
}

export function PurchaseOrderAmountFields({
  amounts,
  currency,
  locale,
  showTotal = true,
}: {
  amounts: PurchaseOrderAmounts;
  currency: string;
  locale: Locale;
  showTotal?: boolean;
}) {
  const L = label(locale);
  const minimum = amounts.minimumOrder;
  const freight = amounts.freight;
  const money = (net: string, units = currency) =>
    `${locale === "de" ? net.replace(".", ",") : net} ${units}`;
  return (
    <>
      <div>
        <dt>{L("Warenwert (netto)", "Goods subtotal (net)")}</dt>
        <dd>{money(amounts.goodsNet)}</dd>
      </div>
      {minimum && (
        <>
          <div>
            <dt>
              {L("Mindestbestellwert (netto)", "Minimum order value (net)")}
            </dt>
            <dd>{money(minimum.minimumNet, minimum.currency)}</dd>
          </div>
          <div>
            <dt>
              {L("Mindermengenzuschlag (netto)", "Small-order surcharge (net)")}
            </dt>
            <dd>
              {minimum.appliedSurchargeNet !== null
                ? money(minimum.appliedSurchargeNet, minimum.currency)
                : minimum.surchargeNet === null
                  ? L("Nicht hinterlegt", "Not configured")
                  : L("Fällt nicht an", "Not charged")}
            </dd>
          </div>
        </>
      )}
      {freight && (
        <>
          <div>
            <dt>{L("Frachtkosten (netto)", "Freight (net)")}</dt>
            <dd>
              <span>
                {money(
                  freight.appliedFreightNet ?? freight.net,
                  freight.currency,
                )}
              </span>
              {freight.waived && (
                <>
                  {" · "}
                  <span>{L("Frachtkosten entfallen", "Freight waived")}</span>
                </>
              )}
            </dd>
          </div>
          {freight.freeFromNet !== null && (
            <div>
              <dt>{L("Frachtfrei ab (netto)", "Free freight from (net)")}</dt>
              <dd>{money(freight.freeFromNet, freight.currency)}</dd>
            </div>
          )}
        </>
      )}
      {showTotal && (
        <div>
          <dt>{L("Bestellsumme (netto)", "Order total (net)")}</dt>
          <dd>
            <strong>{money(amounts.totalNet)}</strong>
          </dd>
        </div>
      )}
    </>
  );
}

export function PurchaseOrderDeliveryDaysFields({
  deliveryWeekdays,
  exceptionAccepted,
  locale,
}: {
  deliveryWeekdays: readonly IsoWeekday[];
  exceptionAccepted?: boolean;
  locale: Locale;
}) {
  const L = label(locale);
  return (
    <>
      <div>
        <dt>{L("Reguläre Liefertage", "Standard delivery days")}</dt>
        <dd>{deliveryWeekdayList(deliveryWeekdays, locale)}</dd>
      </div>
      {exceptionAccepted && (
        <div>
          <dt>{L("Terminabweichung", "Delivery-date exception")}</dt>
          <dd>
            {L(
              "Abweichender Liefertermin bestätigt",
              "Delivery-date exception confirmed",
            )}
          </dd>
        </div>
      )}
    </>
  );
}

export function PurchaseOrderPaymentTermFields({
  term,
  locale,
}: {
  term: PurchaseOrder["paymentTerm"];
  locale: Locale;
}) {
  const L = label(locale);
  const days = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "day",
    unitDisplay: "long",
  });
  return (
    <>
      <div>
        <dt>{L("Zahlungsziel", "Payment term")}</dt>
        <dd>{term?.name ?? "—"}</dd>
      </div>
      {term && (
        <div>
          <dt>{L("Zahlungsfrist", "Payment period")}</dt>
          <dd>{days.format(term.dueDays)}</dd>
        </div>
      )}
      {term?.installments && (
        <div>
          <dt>{L("Ratenplan", "Installment plan")}</dt>
          <dd>
            <ol>
              {term.installments.map(({ days: offset, basisPoints }) => (
                <li key={offset}>
                  {new Intl.NumberFormat(locale, {
                    style: "percent",
                    maximumFractionDigits: 2,
                  }).format(basisPoints / 10000)}{" "}
                  · {days.format(offset)}
                </li>
              ))}
            </ol>
          </dd>
        </div>
      )}
      {term?.discount && (
        <EarlyPaymentDiscountFields discount={term.discount} locale={locale} />
      )}
    </>
  );
}

export function PurchaseOrderPaymentMethodField({
  method,
  locale,
}: {
  method: NonNullable<PurchaseOrder["paymentMethod"]>;
  locale: Locale;
}) {
  const L = label(locale);
  return (
    <div>
      <dt>{L("Zahlungsart", "Payment method")}</dt>
      <dd>
        <span>{method.name}</span> <span>({method.code})</span>
      </dd>
    </div>
  );
}

export function PurchaseOrderAgreementFields({
  agreement,
  locale,
}: {
  agreement: PurchaseOrderAgreement;
  locale: Locale;
}) {
  const L = label(locale);
  return (
    <div>
      <dt>{L("Konditionsvereinbarung", "Terms agreement")}</dt>
      <dd>
        {agreement.title} · {L("Freigabe", "Revision")} {agreement.number}
        <br />
        {L("Gültig ab", "Valid from")} {orderDate(agreement.validFrom, locale)}
        {agreement.validUntil &&
          ` ${L("bis einschließlich", "through")} ${orderDate(agreement.validUntil, locale)}`}
      </dd>
    </div>
  );
}

export function PurchaseOrderOverview({ order }: { order: PurchaseOrder }) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const crmAccess = useModuleAccess("crm");
  const address = order.shipTo;
  const supplierHref = `/p/${encodeURIComponent(project.id)}/purchasing?${new URLSearchParams({ supplier: order.supplierId })}`;
  return (
    <dl className={styles.fields}>
      <div>
        <dt>{L("Lieferant", "Supplier")}</dt>
        <dd>
          <Link href={supplierHref}>{order.supplierName}</Link>
        </dd>
      </div>
      <div>
        <dt>{L("Status", "Status")}</dt>
        <dd>
          <OrderStatus status={order.status} locale={locale} />
        </dd>
      </div>
      <div>
        <dt>{L("Bestelldatum (UTC)", "Order date (UTC)")}</dt>
        <dd>
          <time dateTime={order.issuedAt}>
            {orderDate(order.issuedAt, locale)}
          </time>
        </dd>
      </div>
      <div>
        <dt>{L("Gewünschte Lieferung", "Requested delivery")}</dt>
        <dd>{orderDate(order.requestedDeliveryOn, locale)}</dd>
      </div>
      <div>
        <dt>{L("Zugesagte Lieferung", "Promised delivery")}</dt>
        <dd>{orderDate(order.promisedDeliveryOn, locale)}</dd>
      </div>
      {order.deliverySchedule && (
        <PurchaseOrderDeliveryDaysFields
          deliveryWeekdays={order.deliverySchedule.deliveryWeekdays}
          exceptionAccepted={order.deliverySchedule.exceptionAccepted}
          locale={locale}
        />
      )}
      <div>
        <dt>{L("Währung", "Currency")}</dt>
        <dd>{order.currency}</dd>
      </div>
      <PurchaseOrderPaymentTermFields
        term={order.paymentTerm}
        locale={locale}
      />
      {order.paymentMethod && (
        <PurchaseOrderPaymentMethodField
          method={order.paymentMethod}
          locale={locale}
        />
      )}
      {order.deliveryTerm && (
        <DeliveryTermFields term={order.deliveryTerm} locale={locale} />
      )}
      {order.agreement && (
        <PurchaseOrderAgreementFields
          agreement={order.agreement}
          locale={locale}
        />
      )}
      {order.commercialAmounts && (
        <PurchaseOrderAmountFields
          amounts={order.commercialAmounts}
          currency={order.currency}
          locale={locale}
        />
      )}
      <div className={styles.address}>
        <dt>{L("Lieferadresse", "Ship to")}</dt>
        <dd>
          {address.name}
          <br />
          {address.street}
          <br />
          {address.postalCode} {address.city}
          <br />
          {address.country}
        </dd>
      </div>
      {crmAccess.write && order.supplierDocument && (
        <SupplierDocumentSnapshotFields
          snapshot={order.supplierDocument}
          locale={locale}
        />
      )}
      {order.cancellation && (
        <div className={styles.address}>
          <dt>{L("Stornogrund", "Cancellation reason")}</dt>
          <dd>{order.cancellation.reason}</dd>
        </div>
      )}
    </dl>
  );
}

export function PurchaseOrderLines({ order }: { order: PurchaseOrder }) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const inventory = useShell().modules.find(({ id }) => id === "inventory");
  const showArticles = inventory?.enabled && inventory.access !== "none";
  const articleRoot = `/p/${encodeURIComponent(project.id)}/inventory/articles/`;

  return (
    <ul className={supplierStyles.sourceList}>
      {order.lines.map((line) => {
        const unit = line.price.unitCode;
        return (
          <li key={line.id} className={styles.line}>
            <strong>
              {line.position}.{" "}
              {showArticles ? (
                <Link href={articleRoot + encodeURIComponent(line.articleId)}>
                  {line.articleName}
                </Link>
              ) : (
                line.articleName
              )}
            </strong>
            <span>
              {line.articleSku} · {L("Lieferanten-SKU", "Supplier SKU")}{" "}
              {line.supplierSku}
            </span>
            {line.description && <p>{line.description}</p>}
            <dl className={styles.fields}>
              <div>
                <dt>{L("Bestellt", "Ordered")}</dt>
                <dd>
                  {quantity(line.quantity, locale)} {unit}
                </dd>
              </div>
              <div>
                <dt>{L("Erhalten", "Received")}</dt>
                <dd>
                  {quantity(line.receivedQuantity, locale)} {unit}
                </dd>
              </div>
              <div>
                <dt>{L("Storniert", "Cancelled")}</dt>
                <dd>
                  {quantity(line.cancelledQuantity, locale)} {unit}
                </dd>
              </div>
              <div>
                <dt>{L("Restmenge", "Remaining")}</dt>
                <dd>
                  {quantity(line.remainingQuantity, locale)} {unit}
                </dd>
              </div>
              <div>
                <dt>{L("Nettopreis", "Net price")}</dt>
                <dd>
                  {quantity(line.price.net, locale)} {line.price.currency} /{" "}
                  {unit}
                </dd>
              </div>
              {line.price.appliedDiscountBasisPoints && (
                <div>
                  <dt>{L("Preiskondition", "Price condition")}</dt>
                  <dd>{appliedSupplierDiscount(line.price, locale)}</dd>
                </div>
              )}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}
