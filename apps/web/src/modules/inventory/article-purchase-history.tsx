"use client";

import { formatDateOnly } from "@/lib/date-only";
import { useState } from "react";
import { Badge, Empty, Loading } from "@/components/ui/primitives";
import { PricingField as Field, pricingControl } from "@/components/erp/sales-pricing-editors";
import type { z } from "zod";
import type { Locale } from "@/lib/i18n";
import { formatPrice } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { ArticleSourcingPage, sourcePricePage } from "../../../../../packages/schemas/src/purchasing";
import type { PricingContext, PricingLocale } from "./article-pricing-context";
import { PricingPager } from "./article-pricing-sales";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-pricing.module.css";

type Status = "" | "current" | "historical" | "future";
type HistoryPage = z.output<typeof sourcePricePage>;

export function ArticlePurchaseHistory({ projectId, articleId, locale, context }: {
  projectId: string; articleId: string; locale: Locale; context: PricingContext;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [sourcePage, setSourcePage] = useState(1);
  const [chosen, setChosen] = useState("");
  const [status, setStatus] = useState<Status>("");
  const [page, setPage] = useState(1);
  const base = `/projects/${projectId}/purchasing`;
  const sources = useInventoryQuery<ArticleSourcingPage>(`${base}/articles/${articleId}/sources?page=${sourcePage}&pageSize=10`);
  const data = sources.fresh;
  const source = data?.items.find(({ id }) => id === chosen) ?? data?.items[0];
  const query = new URLSearchParams({
    currency: context.currency,
    asOf: context.on,
    page: String(page),
    pageSize: "10",
    ...(status && { status }),
  });
  const result = useInventoryQuery<HistoryPage>(source ? `${base}/suppliers/${source.supplierId}/sources/${source.id}/prices?${query}` : null);
  const history = result.fresh;
  const statuses = {
    current: L("Gültig", "Current"),
    historical: L("Historisch", "Historical"),
    future: L("Zukünftig", "Future"),
  };
  return (
    <div className="work-stack">
      {sources.loading && <Loading label={L("Bezugsquellen werden geladen …", "Loading supplier sources…")} />}
      {sources.error && <InventoryRequestError error={sources.error} locale={locale} retry={sources.refresh} />}
      {data && (
        <>
          {!data.items.length ? <Empty title={L("Keine Bezugsquellen", "No supplier sources")} /> : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name={L("Bezugsquelle", "Supplier source")}>
                <select className={pricingControl} value={source?.id ?? ""} onChange={(event) => { setChosen(event.target.value); setPage(1); }}>
                  {data.items.map((row) => <option key={row.id} value={row.id}>{row.supplierName}{row.supplierSku ? ` · ${row.supplierSku}` : ""}</option>)}
                </select>
              </Field>
              <Field name={L("Gültigkeitsstatus", "Validity status")}>
                <select className={pricingControl} value={status} onChange={(event) => { setStatus(event.target.value as Status); setPage(1); }}>
                  <option value="">{L("Alle", "All")}</option>
                  {Object.entries(statuses).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
                </select>
              </Field>
            </div>
          )}
          <PricingPager page={sourcePage} total={data.total} onPage={(next) => { setSourcePage(next); setChosen(""); setPage(1); }} L={L} />
        </>
      )}
      {result.loading && <Loading label={L("EK-Historie wird geladen …", "Loading purchase price history…")} />}
      {result.error && <InventoryRequestError error={result.error} locale={locale} retry={result.refresh} />}
      {history && (
        <>
          {!history.items.length && <Empty title={L("Keine Einkaufspreise im gewählten Kontext", "No purchase prices in the selected context")} />}
          <ul className={styles.rows}>
            {history.items.map((row) => (
              <li className={styles.card} key={row.id}>
                <div className={styles.rowHeader}>
                  <strong>{formatPrice(row.net, row.currency, locale)} / {formatPriceUnit(row.unitCode, locale)}</strong>
                  {row.status && <Badge>{statuses[row.status]}</Badge>}
                </div>
                <p>{L("Quellenversion", "Source version")} {row.sourceVersion} · {formatDateOnly(row.validFrom, locale)} – {row.validUntil ? formatDateOnly(row.validUntil, locale) : L("offen", "open")}</p>
                {row.priceList && <p>{row.priceList.code} · {row.priceList.name} · {L("Version", "Revision")} {row.priceList.revision}</p>}
                <details>
                  <summary>{L("Revisionsnachweis", "Revision evidence")}</summary>
                  <p>{formatPrice(row.net, row.currency, locale, true)} / {formatPriceUnit(row.unitCode, locale)}</p>
                  <p>{row.createdAt}{row.actorId ? ` · ${row.actorId}` : ""}</p>
                  {row.reason && <p>{row.reason}</p>}
                </details>
              </li>
            ))}
          </ul>
          <PricingPager page={page} total={history.total} onPage={setPage} L={L} />
        </>
      )}
    </div>
  );
}
