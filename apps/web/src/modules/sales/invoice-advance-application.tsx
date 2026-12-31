import type { Locale } from "@/lib/i18n";
import { formatExactMoney } from "@/platform/ui/money";
import { parseAmount } from "../../../../../packages/money/src/index";
import type { SalesInvoiceAdvanceApplication } from "../../../../../packages/schemas/src/sales-order-advance";

const copy = {
  de: {
    title: "Anzahlungsverrechnung",
    total: "Gesamtleistung",
    applied: "Verrechnete Anzahlung",
    planned: "Vorgesehene Anzahlung",
    remaining: "Rest bei Ausgabe",
    plannedRemaining: "Offener Rest",
    sources: "Anzahlungsbelege",
    net: "Netto",
    tax: "Steuer",
  },
  en: {
    title: "Advance application",
    total: "Full service",
    applied: "Applied advance",
    planned: "Planned advance application",
    remaining: "Remaining at issue",
    plannedRemaining: "Open remainder",
    sources: "Advance receipts",
    net: "Net",
    tax: "Tax",
  },
};

type Props = {
  application: SalesInvoiceAdvanceApplication;
  locale: Locale;
  preview?: boolean;
};

export function InvoiceAdvanceApplication({
  application,
  locale,
  preview,
}: Props) {
  const labels = copy[locale];
  const money = (value: string) =>
    formatExactMoney(
      parseAmount(value, 2).toString(),
      application.currency,
      locale,
    );
  const rows = [
    [labels.total, application.total],
    [preview ? labels.planned : labels.applied, application.applied],
    [
      preview ? labels.plannedRemaining : labels.remaining,
      application.remaining,
    ],
  ] as const;

  return (
    <section
      aria-label={labels.title}
      className="work-stack min-w-0"
      data-testid="sales-invoice-advance-application"
    >
      <dl
        className="record-detail min-w-0"
        aria-live={preview ? "polite" : undefined}
      >
        {rows.map(([label, amount]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="tabular-nums">
              <span className="block [font-weight:var(--ods-weight-medium)]">{money(amount.gross)}</span>
              <span className="muted text-ods-label">
                {labels.net} {money(amount.net)} · {labels.tax}{" "}
                {money(amount.tax)}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {application.sources.length > 0 && (
        <details className="work-stack min-w-0">
          <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
            {labels.sources}
          </summary>
          <ul className="settings-rows">
            {application.sources.map(
              ({ receiptId, documentNumber, valueDate, applied }) => (
                <li
                  key={receiptId}
                  className="min-w-0 py-ods-8 [overflow-wrap:anywhere]"
                >
                  <strong>{documentNumber}</strong> ·{" "}
                  <time dateTime={valueDate}>{valueDate}</time>
                  <p className="tabular-nums">{money(applied.gross)}</p>
                  <p className="muted text-ods-label tabular-nums">
                    {labels.net} {money(applied.net)} · {labels.tax}{" "}
                    {money(applied.tax)}
                  </p>
                </li>
              ),
            )}
          </ul>
        </details>
      )}
    </section>
  );
}

export function InvoiceAdvanceApplicationFallback(props: Props) {
  return (
    <details
      className="work-stack min-w-0"
      data-testid="sales-invoice-advance-application-fallback"
    >
      <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
        {copy[props.locale].title}
      </summary>
      <InvoiceAdvanceApplication {...props} />
    </details>
  );
}
