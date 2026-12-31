"use client";

import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { FinanceRefundStatus } from "@/platform/ui/finance-refund-status";
import { formatExactMoney } from "@/platform/ui/money";
import type { SalesInvoiceCorrectionContext } from "../../../../../packages/schemas/src/sales-invoice-correction";

export function InvoiceRefundsPanel({
  context,
}: {
  context: SalesInvoiceCorrectionContext;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const credits = context.corrections.flatMap((correction) =>
    correction.refunds && correction.customerCreditInvoiceId
      ? [
          {
            id: correction.id,
            creditId: correction.customerCreditInvoiceId,
            reference: correction.number,
            currency: correction.currency,
            refunds: correction.refunds,
          },
        ]
      : [],
  );
  if (!credits.length) return null;
  const title = locale === "de" ? "Rückerstattungen" : "Refunds";
  const refundable =
    locale === "de" ? "Erstattbares Guthaben" : "Refundable credit";
  const open =
    locale === "de"
      ? "Rückerstattung in Finance öffnen"
      : "Open refund in Finance";
  const empty =
    locale === "de" ? "Keine Rückerstattung erfasst." : "No refund recorded.";
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: project.timezone,
  });

  return (
    <section
      aria-label={title}
      className="work-stack min-w-0"
      data-testid="sales-invoice-refunds"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{title}</h3>
      <ul className="m-0 list-none space-y-3 p-0">
        {credits.map(({ id, creditId, reference, currency, refunds }) => (
          <li key={id} className="work-stack min-w-0 rounded-ods-panel border p-ods-12">
            <h4 className="[font-weight:var(--ods-weight-medium)] [overflow-wrap:anywhere]">
              {reference}
            </h4>
            <dl className="record-detail">
              <div>
                <dt>{refundable}</dt>
                <dd>
                  {formatExactMoney(
                    refunds.refundableAmountMicros,
                    currency,
                    locale,
                  )}
                </dd>
              </div>
            </dl>
            {refunds.intents.length ? (
              <ul className="m-0 list-none space-y-2 p-0">
                {refunds.intents.map((intent) => {
                  const time = intent.settledAt ?? intent.createdAt;
                  return (
                    <li
                      key={intent.id}
                      className="flex flex-wrap items-center gap-x-ods-12 gap-y-ods-4"
                    >
                      <FinanceRefundStatus
                        status={intent.status}
                        locale={locale}
                      />
                      <span>
                        {formatExactMoney(
                          intent.amountMicros,
                          intent.currency,
                          locale,
                        )}
                      </span>
                      <time
                        className="text-ods-label text-ods-muted-text"
                        dateTime={time}
                      >
                        {date.format(new Date(time))}
                      </time>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-ods-label text-ods-muted-text">{empty}</p>
            )}
            <AppLink
              className="text-link inline-flex min-h-[var(--ods-mobile-touch-target)] items-center self-start orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
              href={`${hrefOf("finance-invoices")}?invoice=${encodeURIComponent(creditId)}`}
            >
              {open}
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
