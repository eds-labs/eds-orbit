"use client";

import { Badge } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { SalesInvoiceSettlement } from "../../../../../packages/schemas/src/sales-settlement";
import { AppLink } from "./app-link";
import { formatExactMoney } from "./money";

const copy = {
  de: {
    title: "Zahlungsstatus",
    total: "Gebuchter Rechnungsbetrag",
    open: "Offener Betrag",
    history: "Zahlungshistorie",
    reversed: "Zuordnung zurückgenommen",
    noPayments: "Keine Zahlungen zugeordnet.",
    openFinance: "Finance-Rechnung öffnen",
    recordPayment: "Zahlung in Finance erfassen",
    status: {
      not_posted: "Noch nicht gebucht",
      not_required: "Keine Finance-Buchung erforderlich",
      unavailable: "Zahlungsdaten nicht verfügbar",
      unpaid: "Unbezahlt",
      partially_paid: "Teilweise ausgeglichen",
      paid: "Bezahlt",
      corrected: "Korrigiert",
    },
  },
  en: {
    title: "Payment status",
    total: "Posted invoice total",
    open: "Open amount",
    history: "Payment history",
    reversed: "Allocation reversed",
    noPayments: "No payment allocations.",
    openFinance: "Open Finance invoice",
    recordPayment: "Record payment in Finance",
    status: {
      not_posted: "Not yet posted",
      not_required: "Accounting entry not required",
      unavailable: "Payment information unavailable",
      unpaid: "Unpaid",
      partially_paid: "Partly settled",
      paid: "Paid",
      corrected: "Corrected",
    },
  },
};

export function useSalesSettlementFinanceRead() {
  const finance = useShell().modules.find(({ id }) => id === "finance");
  return Boolean(
    finance && moduleUsable(finance) && accessReaches(finance.access, "editor"),
  );
}

export function SalesInvoiceSettlementPanel({
  settlement,
}: {
  settlement: SalesInvoiceSettlement;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const financeRead = useSalesSettlementFinanceRead();
  const labels = copy[locale];
  const status =
    financeRead ||
    settlement.status === "not_posted" ||
    settlement.status === "not_required"
      ? settlement.status
      : "unavailable";
  const details = financeRead && "currency" in settlement ? settlement : null;
  const bookingDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const reversalDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: project.timezone,
  });

  return (
    <section
      className="work-stack min-w-0"
      aria-label={labels.title}
      data-testid="sales-invoice-settlement"
    >
      <div>
        <Badge>{labels.status[status]}</Badge>
      </div>
      {details && (
        <>
          <dl className="record-detail min-w-0">
            <div>
              <dt>{labels.total}</dt>
              <dd className="tabular-nums">
                {formatExactMoney(
                  details.totalMicros,
                  details.currency,
                  locale,
                )}
              </dd>
            </div>
            {details.openAmountMicros !== null && (
              <div>
                <dt>{labels.open}</dt>
                <dd className="tabular-nums" data-testid="sales-open-amount">
                  {formatExactMoney(
                    details.openAmountMicros,
                    details.currency,
                    locale,
                  )}
                </dd>
              </div>
            )}
          </dl>
          <div className="work-stack">
            <strong>{labels.history}</strong>
            {details.payments.length ? (
              <ul
                aria-label={labels.history}
                className="space-y-1"
                data-testid="sales-invoice-payment-history"
              >
                {details.payments.map(
                  ({ id, bookedOn, amountMicros, voidedAt }) => (
                    <li
                      key={id}
                      className="flex flex-wrap items-baseline gap-x-2"
                    >
                      <time dateTime={bookedOn}>
                        {bookingDate.format(new Date(bookedOn))}
                      </time>
                      <span className="tabular-nums">
                        {formatExactMoney(
                          amountMicros,
                          details.currency,
                          locale,
                        )}
                      </span>
                      {voidedAt && (
                        <Badge tone="warning">
                          {labels.reversed}{" "}
                          <time dateTime={voidedAt}>
                            {reversalDate.format(new Date(voidedAt))}
                          </time>
                        </Badge>
                      )}
                    </li>
                  ),
                )}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                {labels.noPayments}
              </p>
            )}
          </div>
          <AppLink
            className="text-link"
            href={`${hrefOf("finance.invoices")}?${new URLSearchParams({ invoice: details.financeInvoiceId })}`}
          >
            {details.canRecordPayment
              ? labels.recordPayment
              : labels.openFinance}
          </AppLink>
        </>
      )}
    </section>
  );
}
