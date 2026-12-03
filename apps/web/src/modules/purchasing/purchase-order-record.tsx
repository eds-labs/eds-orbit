"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import type { PurchaseOrder } from "../../../../../packages/schemas/src/purchasing-orders";
import { label } from "./requests";
import { appliedSupplierDiscount } from "./supplier-prices-conditions";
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

export function PurchaseOrderOverview({ order }: { order: PurchaseOrder }) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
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
      <div>
        <dt>{L("Währung", "Currency")}</dt>
        <dd>{order.currency}</dd>
      </div>
      <div>
        <dt>{L("Zahlungskondition", "Payment term")}</dt>
        <dd>{order.paymentTerm?.name ?? "—"}</dd>
      </div>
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
