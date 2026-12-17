import { Badge } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { formatExactMoney } from "@/platform/ui/money";
import { parseAmount } from "../../../../../packages/money/src/index";
import type { SalesOrderListItem } from "../../../../../packages/schemas/src/sales-order-list";
import styles from "./order-workspace.module.css";

type Indicator = NonNullable<
  SalesOrderListItem[
    "source" | "availability" | "clarification" | "shippingStatus"]
>;

const labels = {
  offer: { de: "Angebot", en: "Offer" },
  direct_sale: { de: "Direktverkauf", en: "Direct sale" },
  replacement: { de: "Ersatzlieferung", en: "Replacement" },
  order_draft: { de: "Auftragsentwurf", en: "Order draft" },
  unavailable: { de: "Nicht verfügbar", en: "Unavailable" },
  reserved: { de: "Reserviert", en: "Reserved" },
  available: { de: "Verfügbar", en: "Available" },
  missing_stock: { de: "Ware fehlt", en: "Missing stock" },
  not_applicable: { de: "Entfällt", en: "Not applicable" },
  release_missing: { de: "Freigabe fehlt", en: "Release missing" },
  delivery_overdue: { de: "Termin überfällig", en: "Overdue" },
  review_required: { de: "Prüfung nötig", en: "Review required" },
  pending: { de: "Ausstehend", en: "Pending" },
  label_created: { de: "Etikett erstellt", en: "Label created" },
  in_transit: { de: "Unterwegs", en: "In transit" },
  out_for_delivery: { de: "In Zustellung", en: "Out for delivery" },
  delivered: { de: "Zugestellt", en: "Delivered" },
  mixed: { de: "Mehrere Status", en: "Mixed" },
} satisfies Record<Indicator, Record<Locale, string>>;

export function OrderIndicator({
  value,
  locale,
}: {
  value: Indicator | null;
  locale: Locale;
}) {
  if (value === null)
    return (
      <span
        aria-label={
          locale === "de" ? "Kein Klärungsgrund" : "No clarification needed"
        }
      >
        —
      </span>
    );
  const label = labels[value][locale];
  switch (value) {
    case "available":
    case "delivered":
      return <Badge tone="success">{label}</Badge>;
    case "reserved":
    case "in_transit":
    case "out_for_delivery":
      return <Badge tone="blue">{label}</Badge>;
    case "missing_stock":
    case "delivery_overdue":
    case "review_required":
    case "release_missing":
      return <Badge tone="warning">{label}</Badge>;
    default:
      return <span className={styles.secondary}>{label}</span>;
  }
}

export function OrderNet({
  value,
  locale,
}: {
  value: SalesOrderListItem["orderValue"];
  locale: Locale;
}) {
  if (!value)
    return (
      <span className={styles.secondary}>{labels.unavailable[locale]}</span>
    );
  return (
    <span className={styles.amount}>
      {formatExactMoney(
        parseAmount(value.amount, 6).toString(),
        value.currency,
        locale,
      )}
    </span>
  );
}

/** Each line has its own unit. Partially fulfilled lines never count as completed. */
export function Fulfillment({
  value,
  locale,
}: {
  value: SalesOrderListItem["fulfillment"];
  locale: Locale;
}) {
  if (!value?.totalLines)
    return (
      <span className={styles.secondary}>{labels.unavailable[locale]}</span>
    );
  const { completeLines, totalLines, partialLines } = value;
  const text =
    locale === "de"
      ? `${completeLines} von ${totalLines} Positionen erfüllt, ${partialLines} teilweise erfüllt`
      : `${completeLines} of ${totalLines} lines fulfilled, ${partialLines} partially fulfilled`;
  return (
    <div className={styles.progress} title={text}>
      <span className="sr-only">{text}</span>
      <div aria-hidden="true">
        {completeLines} / {totalLines}
        {partialLines > 0 && (
          <span className={styles.partial}>
            {" "}
            · {partialLines} {locale === "de" ? "teilw." : "partial"}
          </span>
        )}
      </div>
      <span aria-hidden="true" className={styles.track}>
        <span style={{ width: `${(completeLines / totalLines) * 100}%` }} />
        <span style={{ width: `${(partialLines / totalLines) * 100}%` }} />
      </span>
    </div>
  );
}
