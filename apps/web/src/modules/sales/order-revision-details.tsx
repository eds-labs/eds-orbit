import type { Locale } from "@/lib/i18n";
import type {
  SalesOrderRevision,
  SalesOrderRevisionPreview,
} from "../../../../../packages/schemas/src/sales-order-revision";
import { displaySalesQuantity } from "./sales-position-values";

type Change = SalesOrderRevision | SalesOrderRevisionPreview;
type Values = Change["lines"][number]["before"];

const quantityLabels = {
  ordered: ["Bestellt", "Ordered"],
  open: ["Offen", "Outstanding"],
  reserved: ["Reserviert", "Reserved"],
  delivered: ["Geliefert", "Delivered"],
  canceled: ["Storniert", "Canceled"],
} as const;

export function orderRevisionLabel(kind: Change["kind"], locale: Locale) {
  return kind === "amendment"
    ? locale === "de"
      ? "Auftragsänderung"
      : "Order amendment"
    : locale === "de"
      ? "Teilstorno"
      : "Partial cancellation";
}

export function OrderRevisionComparison({
  change,
  locale,
}: {
  change: Change;
  locale: Locale;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const before = change.beforeConditions.paymentConditions;
  const after = change.afterConditions.paymentConditions;
  const conditions = [
    {
      label: L("Zahlungsart", "Payment method"),
      before: orderPaymentMethodLabel(before),
      after: orderPaymentMethodLabel(after),
    },
    {
      label: L("Zahlungsziel", "Payment term"),
      before: orderPaymentTermLabel(before, locale),
      after: orderPaymentTermLabel(after, locale),
    },
    {
      label: L("Lieferbedingungen", "Delivery terms"),
      before: change.beforeConditions.deliveryTerms,
      after: change.afterConditions.deliveryTerms,
    },
  ].filter(({ before, after }) => before !== after);
  const money = (value: string) =>
    `${locale === "de" ? value.replace(".", ",") : value} ${change.currency}`;
  return (
    <div className="work-stack min-w-0">
      {change.lines.map((line) => {
        const quantities = Object.keys(quantityLabels) as Array<
          keyof typeof quantityLabels
        >;
        const quantity = (value: Values["ordered"]) =>
          [displaySalesQuantity(value, locale), line.unit]
            .filter(Boolean)
            .join(" ");
        return (
          <section className="work-stack min-w-0" key={line.lineId}>
            <h4 className="font-semibold [overflow-wrap:anywhere]">
              {line.description}
            </h4>
            <Comparison
              label={line.description}
              locale={locale}
              rows={[
                ...quantities.map((key) => ({
                  label: quantityLabels[key][locale === "de" ? 0 : 1],
                  before: quantity(line.before[key]),
                  after: quantity(line.after[key]),
                })),
                {
                  label: L("Nettostückpreis", "Net unit price"),
                  before: money(line.before.unitNet),
                  after: money(line.after.unitNet),
                },
              ]}
            />
            {Number(line.reservationReleased) > 0 && (
              <p>
                {L("Freigegebene Reservierung", "Reservation released")}{" "}
                <strong>{quantity(line.reservationReleased)}</strong>
              </p>
            )}
          </section>
        );
      })}
      {conditions.length > 0 && (
        <Comparison
          label={L("Geänderte Konditionen", "Changed terms")}
          locale={locale}
          rows={conditions}
        />
      )}
      <Comparison
        label={L("Auftragssummen", "Order totals")}
        locale={locale}
        rows={[
          { key: "net", label: L("Netto", "Net") },
          { key: "tax", label: L("Steuer", "Tax") },
          { key: "gross", label: L("Brutto", "Gross") },
        ].map(({ key, label }) => {
          const field = key as keyof Change["beforeTotals"];
          return {
            label,
            before: money(change.beforeTotals[field]),
            after: money(change.afterTotals[field]),
          };
        })}
      />
    </div>
  );
}

type OrderPaymentConditions = Change["beforeConditions"]["paymentConditions"];

export function orderPaymentMethodLabel(conditions: OrderPaymentConditions) {
  const method = conditions?.method;
  return method && `${method.name} (${method.code})`;
}

export function orderPaymentTermLabel(
  conditions: OrderPaymentConditions,
  locale: Locale,
) {
  const term = conditions?.term;
  if (!term) return;
  const de = locale === "de";
  const days = (count: number) => `${count} ${de ? "Tage" : "days"}`;
  const percentage = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  const percent = (basisPoints: number) =>
    percentage.format(basisPoints / 10_000);
  return [
    `${term.name} (${term.code})`,
    days(term.dueDays),
    ...(term.discount
      ? [
          `${de ? "Skonto" : "Discount"} ${percent(term.discount.basisPoints)} / ${days(term.discount.days)}`,
        ]
      : []),
    ...(term.installments ?? []).map(
      ({ days: installmentDays, basisPoints }) =>
        `${percent(basisPoints)} / ${days(installmentDays)}`,
    ),
  ].join(" · ");
}

function Comparison({
  label,
  locale,
  rows,
}: {
  label: string;
  locale: Locale;
  rows: Array<{ label: string; before?: string | null; after?: string | null }>;
}) {
  const de = locale === "de";
  return (
    <div className="table-wrap max-w-full">
      <table className="table-plain-head" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{label}</th>
            <th scope="col">{de ? "Vorher" : "Before"}</th>
            <th scope="col">{de ? "Nachher" : "After"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label: name, before, after }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td className="[overflow-wrap:anywhere]">{before ?? "—"}</td>
              <td
                className={
                  before === after
                    ? "[overflow-wrap:anywhere]"
                    : "font-semibold [overflow-wrap:anywhere]"
                }
              >
                {after ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
