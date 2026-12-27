"use client";

import { formatDateOnly } from "@/lib/date-only";
import { useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading, Modal } from "@/components/ui/primitives";
import { PricingField as Field, pricingControl } from "@/components/erp/sales-pricing-editors";
import {
  PricingReviewTerms,
  PricingWarningAcknowledgment,
  type PricingTargetReview,
} from "@/components/erp/sales-price-review";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { formatPrice } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { ArticleCalculationInput, ArticleCalculationView } from "../../../../../packages/schemas/src/sales-article-calculation";
import type { SalesPriceListRevision, SalesPriceRuleInput, SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";
import { pricePath, type PricingLocale } from "./article-pricing-context";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";

type Page<T> = { items: T[]; total: number };

export function ArticlePriceProposal({
  projectId, articleId, locale, input, result, onClose, onPublished,
}: {
  projectId: string; articleId: string; locale: Locale;
  input: ArticleCalculationInput; result: ArticleCalculationView;
  onClose: () => void; onPublished: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [bookId, setBookId] = useState("");
  const [ruleId, setRuleId] = useState("");
  const [listSearch, setListSearch] = useState("");
  const [reason, setReason] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [target, setTarget] = useState<{ rule: SalesPriceRuleInput; review: PricingTargetReview }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [identity] = useState(() => ({ ruleId: crypto.randomUUID(), requestId: crypto.randomUUID() }));
  const base = pricePath(projectId);
  const listQuery = new URLSearchParams({
    currency: input.currency,
    on: input.on,
    pageSize: "30",
    ...(listSearch.trim() && { q: listSearch.trim() }),
  });
  const books = useInventoryQuery<Page<SalesPriceListRevision>>(`${base}/lists?${listQuery}`);
  const book = books.fresh?.items.find(({ listId }) => listId === bookId);
  const ruleQuery = new URLSearchParams({
    articleId, listId: bookId, kind: "price", pageSize: "50",
  });
  const rules = useInventoryQuery<Page<SalesPriceRuleRevision>>(book ? `${base}/rules?${ruleQuery}` : null);
  const candidates = rules.fresh?.items.filter(({ unitCode, value }) =>
    unitCode === result.context.unit && value.kind === "price" && value.channelId === input.channelId);
  const selected = candidates?.find((row) => row.ruleId === ruleId);
  const proposal = result.proposal?.status === "ready" ? result.proposal : undefined;

  function changeTarget() {
    setTarget(undefined);
    setAccepted(false);
    setError("");
  }

  async function reviewTarget(event: FormEvent) {
    event.preventDefault();
    if (!book || !proposal || !rules.fresh || saving || (ruleId && !selected)) return;
    changeTarget();
    const value = selected?.value.kind === "price" ? selected.value : {
      kind: "price" as const, campaign: false, combinable: false, convert: false,
      ...(input.channelId && { channelId: input.channelId }),
    };
    const rule: SalesPriceRuleInput = {
      ruleId: selected?.ruleId ?? identity.ruleId,
      requestId: identity.requestId,
      expectedVersion: selected?.version ?? null,
      scope: "list",
      currency: input.currency,
      articleId,
      unitCode: result.context.unit,
      listId: book.listId,
      customerId: null,
      groupId: null,
      validFrom: input.on,
      validUntil: selected?.validUntil && selected.validUntil >= input.on ? selected.validUntil : null,
      archived: false,
      priority: selected?.priority ?? 0,
      value: { ...value, net: proposal.net },
    };
    setSaving(true);
    try {
      const review = await post<PricingTargetReview>(`${base}/articles/${articleId}/calculation/publication/preview`, {
        calculation: input, rule, calculationFingerprint: result.fingerprint,
      });
      setTarget({ rule, review });
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 409
        ? L("Die Preis- oder Kostenbasis wurde geändert. Schließe diesen Dialog und prüfe eine neue Vorschau.", "The price or cost basis changed. Close this dialog and review a new preview.")
        : L("Die Zielrevision konnte nicht geprüft werden.", "The target revision could not be reviewed."));
    } finally { setSaving(false); }
  }

  async function publish() {
    if (!target || target.review.outcome === "blocked" || !reason.trim() || saving ||
      (target.review.outcome === "warning" && !accepted)) return;
    setSaving(true);
    setError("");
    try {
      await post(`${base}/articles/${articleId}/calculation/publish`, {
        calculation: input, calculationFingerprint: result.fingerprint,
        fingerprint: target.review.fingerprint, rule: target.rule, reason: reason.trim(),
        ...(accepted ? { acceptWarning: true } : {}),
      });
      onPublished();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        setTarget(undefined);
        setError(L("Die Preis- oder Kostenbasis wurde geändert. Schließe diesen Dialog und prüfe eine neue Vorschau.", "The price or cost basis changed. Close this dialog and review a new preview."));
      } else setError(L("Der Prüfvorschlag konnte nicht freigegeben werden.", "The reviewed proposal could not be published."));
    } finally { setSaving(false); }
  }

  return (
    <Modal title={L("Geprüfte Preisrevision freigeben", "Publish reviewed price revision")} closeLabel={L("Dialog schließen", "Close dialog")} onClose={() => { if (!saving) onClose(); }}>
      <form className="work-stack" onSubmit={(event) => void reviewTarget(event)}>
        <p><strong>{proposal && formatPrice(proposal.net, input.currency, locale)}</strong> / {formatPriceUnit(result.context.unit, locale)} · {L("gültig ab", "valid from")} {formatDateOnly(input.on, locale)}</p>
        <Field name={L("Preisliste suchen", "Find price list")}>
          <Input type="search" maxLength={120} disabled={saving} value={listSearch} onChange={(event) => {
            setListSearch(event.target.value);
            setBookId("");
            setRuleId("");
            changeTarget();
          }} />
        </Field>
        <Field name={L("Zielpreisliste", "Target price list")}>
          <select className={pricingControl} required disabled={saving} value={bookId} onChange={(event) => { setBookId(event.target.value); setRuleId(""); changeTarget(); }}>
            <option value="">{L("Bitte wählen", "Select")}</option>
            {books.fresh?.items.map((row) => <option key={row.listId} value={row.listId}>{row.code} · {row.name}</option>)}
          </select>
        </Field>
        {books.loading && <Loading label={L("Preislisten werden geladen …", "Loading price lists…")} />}
        {books.error && <InventoryRequestError error={books.error} locale={locale} retry={books.refresh} />}
        {rules.error && <InventoryRequestError error={rules.error} locale={locale} retry={rules.refresh} />}
        {rules.fresh && (
          <Field name={L("Preisregel im Ziel", "Target price rule")}>
            <select className={pricingControl} disabled={saving} value={ruleId} onChange={(event) => { setRuleId(event.target.value); changeTarget(); }}>
              <option value="">{L("Neue Festpreisregel", "New fixed price rule")}</option>
              {candidates?.map((row) => <option key={row.ruleId} value={row.ruleId}>{L("Version", "Revision")} {row.version} · {row.value.kind === "price" && formatPrice(row.value.net, row.currency, locale)} · {formatDateOnly(row.validFrom, locale)}</option>)}
            </select>
          </Field>
        )}
        {target && <PricingReviewTerms review={target.review} currency={input.currency} L={L} />}
        {target?.review.outcome === "warning" && <PricingWarningAcknowledgment accepted={accepted} onChange={setAccepted} L={L} />}
        <Field name={L("Freigabegrund", "Reason for publication")}>
          <Input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant={target ? "outline" : "default"} disabled={saving || !proposal || !book || !rules.fresh || (Boolean(ruleId) && !selected)}>{L("Zielrevision prüfen", "Review target revision")}</Button>
          {target && target.review.outcome !== "blocked" && (
            <Button type="button" disabled={saving || !reason.trim() || (target.review.outcome === "warning" && !accepted)} onClick={() => void publish()}>{L("Preisrevision freigeben", "Publish price revision")}</Button>
          )}
          <Button type="button" disabled={saving} variant="ghost" onClick={onClose}>{L("Schließen", "Close")}</Button>
        </div>
      </form>
    </Modal>
  );
}
