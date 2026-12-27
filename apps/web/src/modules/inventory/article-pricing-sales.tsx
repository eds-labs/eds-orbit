"use client";

import { formatDateOnly } from "@/lib/date-only";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Alert, Badge, Button, Empty, Loading } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { formatPrice, formatPricePercent, formatPriceQuantity } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import {
  PriceListEditor,
  PriceRuleEditor,
  priceKindLabel,
} from "@/components/erp/sales-pricing-editors";
import type { SalesPriceListRevision, SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";
import type { Locale } from "@/lib/i18n";
import type { ArticleDetail } from "./api";
import {
  QuoteAmount,
  pricePath,
  type PricingCapabilities,
  type PricingContext,
  type PricingLocale,
  type PricingQuote,
} from "./article-pricing-context";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-pricing.module.css";

type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
type HistoryRow = SalesPriceRuleRevision & {
  historyStatus: "current" | "future" | "historical" | "archived";
  listCode: string | null;
};
type ArticleLists = Page<{ list: SalesPriceListRevision; quote: PricingQuote }>;
const pageSize = 10;

export function useArticlePricePost<T>(path: string | null, request: object, version = 0) {
  const body = JSON.stringify(request);
  const key = path ? `${path}\n${version}\n${body}` : null;
  const [settled, setSettled] = useState<{ key: string; value?: T; error?: Error }>();
  useEffect(() => {
    if (!path || !key) return;
    const controller = new AbortController();
    api<T>(path, { method: "POST", body, signal: controller.signal }).then(
      (value) => { if (!controller.signal.aborted) setSettled({ key, value }); },
      (reason: unknown) => {
        if (!controller.signal.aborted) setSettled({ key, error: reason instanceof Error ? reason : new Error("Request failed") });
      },
    );
    return () => controller.abort();
  }, [body, key, path]);
  return {
    result: settled?.key === key ? settled?.value : undefined,
    error: settled?.key === key ? settled?.error : undefined,
    loading: key !== null && settled?.key !== key,
  };
}

export function PricingPager({ page, total, onPage, L }: { page: number; total: number; onPage: (page: number) => void; L: PricingLocale }) {
  if (total <= pageSize && page === 1) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label={L("Ergebnisseiten", "Result pages")}>
      <Button type="button" size="sm" variant="outline" disabled={page === 1} onClick={() => onPage(page - 1)}>{L("Zurück", "Previous")}</Button>
      <span>{L("Seite", "Page")} {page} / {pages}</span>
      <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>{L("Weiter", "Next")}</Button>
    </nav>
  );
}

export function ArticlePriceQuote({
  projectId, articleId, locale, context, revision, conditions = false, edit,
}: {
  projectId: string; articleId: string; locale: Locale; context: PricingContext; revision: number;
  conditions?: boolean; edit?: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [retry, setRetry] = useState(0);
  const quote = useArticlePricePost<PricingQuote>(`${pricePath(projectId)}/quote`, {
    ...context,
    ...(conditions ? {} : { partnerId: undefined, channelId: undefined }),
    articleId,
  }, revision + retry);
  const result = quote.result;
  return (
    <div className={styles.card}>
      <h3>{conditions ? L("Kundenpreisvorschau", "Customer price preview") : L("Standard-Verkaufspreis", "Standard sales price")}</h3>
      {quote.loading && <Loading label={L("Preis wird ermittelt …", "Resolving price…")} />}
      {quote.error && <InventoryRequestError error={quote.error} locale={locale} retry={() => setRetry((current) => current + 1)} />}
      {result && <p aria-live="polite"><QuoteAmount quote={result} currency={context.currency} locale={locale} L={L} /></p>}
      {edit && (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={edit}>
            {L("Verkaufspreise öffnen", "Open sales prices")}
          </Button>
        </div>
      )}
      {result?.status === "resolved" && (
        <details className={styles.quoteDetails}>
          <summary>{L("Preisdetails", "Price details")}</summary>
          <dl className={styles.facts}>
            {result.validity && <div><dt>{L("Gültig", "Valid")}</dt><dd>{formatDateOnly(result.validity.validFrom, locale)} – {result.validity.validUntil ? formatDateOnly(result.validity.validUntil, locale) : L("offen", "open")}</dd></div>}
            {result.evidence?.rule && <div><dt>{L("Preisrevision", "Price revision")}</dt><dd>{result.evidence.rule.version}</dd></div>}
            {result.evidence?.tier && <div><dt>{L("Staffel ab", "Tier from")}</dt><dd>{result.evidence.tier}</dd></div>}
            {result.evidence?.derivation?.length ? <div><dt>{L("Listenformel", "List formula")}</dt><dd>{result.evidence.derivation.map(({ formula }) => formula.version).join(" → ")}</dd></div> : null}
            {conditions && result.evidence?.discount && <div><dt>{L("Rabattrevision", "Discount revision")}</dt><dd>{result.evidence.discount.version}</dd></div>}
            {conditions && result.evidence?.matrix && <div><dt>{L("Rabattmatrix", "Discount matrix")}</dt><dd>{L("Revision", "Revision")} {result.evidence.matrix.rule.version}</dd></div>}
            {conditions && result.evidence?.quantityDiscount && <div><dt>{L("Mengenrabatt ab", "Quantity discount from")}</dt><dd>{result.evidence.quantityDiscount.minimum}</dd></div>}
          </dl>
        </details>
      )}
    </div>
  );
}

function rulePrice({ value, currency }: SalesPriceRuleRevision, locale: Locale, exact = false) {
  if ("net" in value) return formatPrice(value.net, currency, locale, exact);
  if (value.kind !== "discount") return "–";
  return value.discount.type === "fixed" ? formatPrice(value.discount.net, currency, locale, exact)
    : formatPricePercent(String(value.discount.basisPoints / 100), locale);
}

export function ArticleRuleHistory({
  projectId, articleId, locale, currency, on, scope, revision, listId, canPrepare = false, onChange,
}: {
  projectId: string; articleId: string; locale: Locale; currency: string; on?: string; scope: "rules" | "conditions";
  revision: number; listId?: string; canPrepare?: boolean;
  onChange?: (rule: SalesPriceRuleRevision) => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [requested, setRequested] = useState({ currency, on, listId, page: 1 });
  const page = requested.currency === currency && requested.listId === listId && requested.on === on ? requested.page : 1;
  const search = new URLSearchParams({ currency, scope, page: String(page), pageSize: String(pageSize) });
  if (listId) search.set("listId", listId);
  if (on) search.set("on", on);
  const result = useInventoryQuery<Page<HistoryRow>>(`${pricePath(projectId)}/articles/${articleId}/history?${search}`);
  const refresh = result.refresh;
  useEffect(() => {
    if (revision) refresh();
    // Refresh on confirmed commercial changes; the query already tracks its URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);
  const data = result.fresh;
  return (
    <div className="work-stack">
      {result.loading && <Loading label={L("Preisrevisionen werden geladen …", "Loading price revisions…")} />}
      {result.error && <InventoryRequestError error={result.error} locale={locale} retry={result.refresh} />}
      {data && (
        <>
          {!data.items.length && <Empty title={L("Keine Preisrevisionen", "No price revisions")} />}
          <ul className={styles.rows}>
            {data.items.map((row) => (
              <li key={row.id} className={styles.card}>
                <div className={styles.rowHeader}>
                  <strong>{priceKindLabel(row.kind, L)} · {rulePrice(row, locale)}{row.unitCode ? ` / ${formatPriceUnit(row.unitCode, locale)}` : ""}</strong>
                  <Badge tone={row.historyStatus === "current" ? "success" : "neutral"}>
                    {row.historyStatus === "current" ? L("Gültig", "Current")
                      : row.historyStatus === "future" ? L("Zukünftig", "Future")
                      : row.historyStatus === "archived" ? L("Archiviert", "Archived") : L("Historisch", "Historical")}
                  </Badge>
                </div>
                <p>{row.listCode && `${row.listCode} · `}{L("Version", "Version")} {row.version} · {formatDateOnly(row.validFrom, locale)} – {row.validUntil ? formatDateOnly(row.validUntil, locale) : L("offen", "open")}</p>
                {row.value.kind === "price" && (
                  <div className={styles.meta}>
                    {row.value.campaign && <Badge>{L("Aktion", "Campaign")}</Badge>}
                    {row.value.channelId && <small>{L("Kanal", "Channel")} {row.value.channelId}</small>}
                    {row.value.tiers?.map((tier) => <span key={tier.minimum}>{L("Ab", "From")} {formatPriceQuantity(tier.minimum, locale)} · {formatPrice(tier.net, row.currency, locale)}</span>)}
                  </div>
                )}
                <details>
                  <summary>{L("Revisionsnachweis", "Revision evidence")}</summary>
                  {rulePrice(row, locale, true) !== rulePrice(row, locale) && <p>{rulePrice(row, locale, true)}</p>}
                  <p>{row.recordedAt} · {row.recordedBy}</p>
                  {row.listId && <p>{L("Preisliste", "Price list")} {row.listId}</p>}
                  {row.customerId && <p>{L("Kunde", "Customer")} {row.customerId}</p>}
                  {row.groupId && <p>{L("Kundengruppe", "Customer group")} {row.groupId}</p>}
                </details>
                {canPrepare && onChange && (
                  <Button type="button" size="sm" variant="outline" onClick={() => onChange(row)}>{L("Revision im Preisdialog öffnen", "Open revision in price editor")}</Button>
                )}
              </li>
            ))}
          </ul>
          <PricingPager page={page} total={data.total} onPage={(next) => setRequested({ currency, on, listId, page: next })} L={L} />
        </>
      )}
    </div>
  );
}

export function ArticleSalesPrices({
  article, projectId, locale, context, capabilities, revision, onChanged,
}: {
  article: ArticleDetail; projectId: string; locale: Locale; context: PricingContext;
  capabilities: PricingCapabilities; revision: number; onChanged: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const base = pricePath(projectId);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [selection, setSelection] = useState<string>();
  const [listEditor, setListEditor] = useState<SalesPriceListRevision | "new">();
  const [ruleEditor, setRuleEditor] = useState<{ rule: SalesPriceRuleRevision | null; list: SalesPriceListRevision | null }>();
  const [notice, setNotice] = useState("");
  const lists = useArticlePricePost<ArticleLists>(`${base}/articles/${article.id}/lists`, {
    ...context,
    partnerId: undefined,
    page,
    pageSize,
  }, revision + retry);
  const selected = lists.result?.items.find(({ list }) => list.listId === selection)?.list;
  const safeSelection = selected ? selection : undefined;
  const afterChange = () => {
    onChanged();
    setNotice(L("Die Preisrevision ist freigegeben.", "The price revision is published."));
    setListEditor(undefined);
    setRuleEditor(undefined);
  };
  return (
    <div className="work-stack">
      <div className={styles.rowHeader}>
        <Link href={`/p/${projectId}/sales/pricing?articleId=${article.id}`}>{L("Zentrale Preise öffnen", "Open central price management")}</Link>
        {capabilities.prepare && <Button type="button" size="sm" variant="outline" onClick={() => setListEditor("new")}>{L("Neue Preisliste", "New price list")}</Button>}
      </div>
      {lists.loading && <Loading label={L("Preislisten werden geladen …", "Loading price lists…")} />}
      {lists.error && <InventoryRequestError error={lists.error} locale={locale} retry={() => setRetry((current) => current + 1)} />}
      {lists.result && (
        <>
          {!lists.result.items.length && <Empty title={L("Keine Preislisten zum Stichtag", "No price lists for this date")} />}
          <ul className={styles.rows}>
            {lists.result.items.map(({ list, quote }) => (
              <li key={list.listId} className={styles.card}>
                <div className={styles.rowHeader}>
                  <strong>{list.code} · {list.name}</strong>
                  {list.standard && <Badge>{L("Standard", "Default")}</Badge>}
                </div>
                <p><QuoteAmount quote={quote} currency={list.currency} locale={locale} L={L} /></p>
                <p>{L("Listenversion", "List version")} {list.version} · {formatDateOnly(list.validFrom, locale)} – {list.validUntil ? formatDateOnly(list.validUntil, locale) : L("offen", "open")}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" aria-pressed={safeSelection === list.listId} onClick={() => setSelection((selected) => selected === list.listId ? undefined : list.listId)}>{L("Artikelrevisionen", "Article revisions")}</Button>
                  {capabilities.prepare && (
                    <>
                      <Button type="button" size="sm" variant="outline" onClick={() => setRuleEditor({ rule: null, list })}>{L("Preisregel anlegen", "Create price rule")}</Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setListEditor(list)}>{L("Listenrevision bearbeiten", "Edit list revision")}</Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <PricingPager page={page} total={lists.result.total} onPage={setPage} L={L} />
        </>
      )}
      <div className={styles.rowHeader}>
        <h3>{selected ? `${L("Artikelrevisionen", "Article revisions")} · ${selected.code}` : L("Artikelpreisrevisionen", "Article price revisions")}</h3>
        {!selected && capabilities.prepare && <Button type="button" size="sm" variant="outline" onClick={() => setRuleEditor({ rule: null, list: null })}>{L("UVP oder Preisfloor anlegen", "Create retail or minimum price rule")}</Button>}
      </div>
      <ArticleRuleHistory {...{ projectId, locale, revision }} articleId={article.id} currency={context.currency} on={context.on} scope="rules" listId={safeSelection} canPrepare={capabilities.prepare} onChange={(rule) => setRuleEditor({ rule, list: selected ?? null })} />
      {notice && <p role="status">{notice}</p>}
      {listEditor && <PriceListEditor path={`${base}/lists`} current={listEditor === "new" ? null : listEditor} owner={capabilities.approve} L={L} onPublish={afterChange} onClose={() => setListEditor(undefined)} />}
      {ruleEditor && <PriceRuleEditor key={ruleEditor.rule?.id ?? ruleEditor.list?.listId ?? "standard"} endpoint={`${base}/rules`} conditions={false} lockedArticle={{ id: article.id, label: `${article.sku} · ${article.name}` }} initialCurrency={context.currency} list={ruleEditor.list} selected={ruleEditor.rule} owner={capabilities.approve} L={L} onPublish={afterChange} onClose={() => setRuleEditor(undefined)} />}
    </div>
  );
}

export function ArticleSalesConditionRules({
  article, projectId, locale, context, capabilities, revision, onChanged,
}: {
  article: ArticleDetail; projectId: string; locale: Locale; context: PricingContext;
  capabilities: PricingCapabilities; revision: number; onChanged: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [editor, setEditor] = useState<SalesPriceRuleRevision | "new">();
  return (
    <>
      <div className={styles.rowHeader}>
        <Link href={`/p/${projectId}/sales/pricing?articleId=${article.id}&pricingView=drafts`}>{L("Rabattgruppen und Matrix öffnen", "Open discount groups and matrix")}</Link>
        {capabilities.approve && <Button type="button" size="sm" variant="outline" onClick={() => setEditor("new")}>{L("Kondition anlegen", "Create condition")}</Button>}
      </div>
      <ArticleRuleHistory {...{ projectId, locale, revision }} articleId={article.id} currency={context.currency} on={context.on} scope="conditions" canPrepare={capabilities.approve} onChange={setEditor} />
      {editor && (
        <PriceRuleEditor endpoint={`${pricePath(projectId)}/conditions`} conditions lockedArticle={{ id: article.id, label: `${article.sku} · ${article.name}` }} initialCurrency={context.currency} list={null} selected={editor === "new" ? null : editor} owner={capabilities.approve} L={L} onClose={() => setEditor(undefined)} onPublish={() => { setEditor(undefined); onChanged(); }} />
      )}
    </>
  );
}
