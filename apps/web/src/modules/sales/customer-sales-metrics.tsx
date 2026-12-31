"use client";

import { useEffect } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { formatExactMoney } from "@/platform/ui/money";
import { useSalesSettlementFinanceRead } from "@/platform/ui/sales-invoice-settlement";
import type { SalesPartnerMetrics } from "../../../../../packages/schemas/src/sales-partner-history";
import { financePath } from "./api";

export function SalesCustomerMetrics({ partnerId }: { partnerId: string }) {
  const { identity, project, revision } = useWorkspace();
  const financeRead = useSalesSettlementFinanceRead();
  return (
    <ScopedMetrics
      key={`${identity.user.id}:${project.workspaceId}:${project.id}:${partnerId}:${financeRead}:${revision}`}
      partnerId={partnerId}
      financeRead={financeRead}
    />
  );
}

function ScopedMetrics({
  partnerId,
  financeRead,
}: {
  partnerId: string;
  financeRead: boolean;
}) {
  const { project, locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Verkaufskennzahlen", "Sales totals");
  const path = `${financePath(project.id)}/sales/partners/${encodeURIComponent(partnerId)}/metrics`;
  const result = useResource<SalesPartnerMetrics>(path);
  const data = result.path === path && !result.loading ? result.data : null;
  const error = result.errorPath === path ? result.error : null;
  const refresh = result.refresh;
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const finance = financeRead ? data?.finance : undefined;
  const empty = L("Keine Belege", "No documents");
  function amounts(
    rows: readonly { currency: string; micros?: string }[],
    testId: string,
  ) {
    return rows.length ? (
      <ul className="grid gap-ods-4">
        {rows.map(({ currency, micros }) => (
          <li
            key={currency}
            className="[font-weight:var(--ods-weight-semibold)] tabular-nums"
            data-testid={testId}
          >
            {micros === undefined
              ? currency + " · " + L("Nicht verfügbar", "Unavailable")
              : formatExactMoney(micros, currency, locale)}
          </li>
        ))}
      </ul>
    ) : (
      <span className="muted">{empty}</span>
    );
  }

  return (
    <section
      className="work-stack min-w-0"
      aria-label={title}
      data-testid="sales-customer-metrics"
    >
      <div className="flex flex-wrap items-baseline gap-ods-8">
        <h3 className="[font-weight:var(--ods-weight-semibold)]">{title}</h3>
        <span className="muted">{L("Gesamtzeitraum", "All time")}</span>
      </div>
      {error ? (
        [401, 403, 404].includes(error.status) ? (
          <Alert>
            {L(
              "Verkaufskennzahlen nicht verfügbar.",
              "Sales totals unavailable.",
            )}
          </Alert>
        ) : (
          <ResourceError error={error} retry={result.refresh} />
        )
      ) : data ? (
        <>
          <dl className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-ods-12">
            <div className="rounded-lg border border-border p-[var(--ods-space-12)]">
              <dt>{L("Auftragsvolumen (brutto)", "Order volume (gross)")}</dt>
              <dd>
                {amounts(
                  data.orderVolume.map(({ currency, grossMicros }) => ({
                    currency,
                    micros: grossMicros,
                  })),
                  "customer-order-volume",
                )}
              </dd>
            </div>
            {finance && (
              <>
                <div className="rounded-lg border border-border p-[var(--ods-space-12)]">
                  <dt>
                    {L("Gebuchter Umsatz (netto)", "Booked revenue (net)")}
                  </dt>
                  <dd>
                    {amounts(
                      finance.map(({ currency, bookedRevenueNetMicros }) => ({
                        currency,
                        micros: bookedRevenueNetMicros,
                      })),
                      "customer-booked-revenue",
                    )}
                  </dd>
                </div>
                <div className="rounded-lg border border-border p-[var(--ods-space-12)]">
                  <dt>{L("Offene Posten", "Open receivables")}</dt>
                  <dd>
                    {amounts(
                      finance.map(({ currency, openReceivableMicros }) => ({
                        currency,
                        micros: openReceivableMicros,
                      })),
                      "customer-open-receivables",
                    )}
                  </dd>
                </div>
              </>
            )}
          </dl>
          {!finance && (
            <p className="muted">
              {L(
                "Finance-Kennzahlen sind hier nicht verfügbar.",
                "Finance totals are unavailable here.",
              )}
            </p>
          )}
        </>
      ) : (
        <Loading
          label={L(
            "Verkaufskennzahlen werden geladen …",
            "Loading Sales totals…",
          )}
        />
      )}
    </section>
  );
}
