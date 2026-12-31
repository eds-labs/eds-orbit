"use client";

import { useState } from "react";
import { Alert, Button, Input, Checkbox } from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import type { ArticleCalculationCostBasis, ArticleCalculationInput } from "../../../../../packages/schemas/src/sales-article-calculation";
import type { SalesPriceRuleInput, SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";

type L10n = (de: string, en: string) => string;

export type PricingTargetReview = {
  fingerprint: string;
  outcome: "ready" | "warning" | "blocked";
  terms: {
    kind: "base" | "breakpoint";
    quantity: string;
    net: string;
    status: "ready" | "warning" | "blocked";
    reason?: string;
  }[];
};

export function PricingReviewTerms({ review, currency, L }: { review: PricingTargetReview; currency: string; L: L10n }) {
  const title = review.outcome === "blocked"
    ? L("Die geprüften Konditionen sperren die Freigabe.", "The reviewed terms block publication.")
    : review.outcome === "warning"
      ? L("Die geprüften Konditionen enthalten eine Mindestmargenwarnung.", "The reviewed terms include a minimum margin warning.")
      : L("Die Zielrevision ist geprüft.", "The target revision passed review.");
  return (
    <Alert kind={review.outcome === "blocked" ? "error" : review.outcome === "warning" ? "warning" : "success"}>
      <p>{title}</p>
      <ul className="grid gap-ods-4">
        {review.terms.map((term) => (
          <li key={term.kind + ":" + term.quantity}>
            {term.kind === "base" ? L("Basispreis", "Base price") : L("Mengenstaffel", "Quantity breakpoint")}
            {" · "}{term.quantity} · {term.net} {currency}
            {term.status === "blocked" ? ` · ${L("Gesperrt", "Blocked")}` : term.status === "warning" ? ` · ${L("Warnung", "Warning")}` : ""}
            {term.reason ? ` (${term.reason})` : ""}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

export function PricingWarningAcknowledgment({ accepted, onChange, L }: { accepted: boolean; onChange: (value: boolean) => void; L: L10n }) {
  return (
    <label className="flex items-start gap-ods-8">
      <Checkbox density="compact" checked={accepted} onChange={(event) => onChange(event.target.checked)} />
      {L("Ich bestätige die angezeigte Mindestmargenwarnung.", "I acknowledge the minimum margin warning.")}
    </label>
  );
}

export function GovernedPriceActions({
  projectId, rule, L, onPending, onPublished,
}: {
  projectId: string; rule: SalesPriceRuleInput; L: L10n;
  onPending: (busy: boolean) => void; onPublished: (row: SalesPriceRuleRevision) => void;
}) {
  const [verified, setVerified] = useState<{ calculation: ArticleCalculationInput; review: PricingTargetReview }>();
  const [reason, setReason] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/projects/${projectId}/sales/pricing/articles/${rule.articleId}/calculation`;
  const ready = Boolean(verified && verified.review.outcome !== "blocked" &&
    (verified.review.outcome !== "warning" || accepted) && reason.trim());

  function pending(next: boolean) {
    setBusy(next);
    onPending(next);
  }
  async function review() {
    if (busy || !rule.articleId || !rule.unitCode || rule.value.kind !== "price") return;
    pending(true);
    setError("");
    setAccepted(false);
    setVerified(undefined);
    try {
      const current = await api<{ policy: { costBasis: ArticleCalculationCostBasis } | null }>(
        `${path}/policy?currency=${rule.currency}`,
      );
      const calculation: ArticleCalculationInput = {
        unit: rule.unitCode,
        on: rule.validFrom,
        quantity: "1",
        currency: rule.currency,
        channelId: rule.value.channelId,
        costBasis: current.policy?.costBasis ?? "manual",
        strategy: { kind: "manual", net: rule.value.net },
      };
      const reviewed = await post<PricingTargetReview>(`${path}/publication/preview`, { calculation, rule });
      setVerified({ calculation, review: reviewed });
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403
        ? L("Für diese Veröffentlichung ist die Kalkulationsberechtigung erforderlich.", "Publishing this price requires calculation permission.")
        : L("Die Zielrevision konnte nicht geprüft werden.", "The target revision could not be reviewed."));
    } finally { pending(false); }
  }
  async function publish() {
    if (!verified || !ready || busy) return;
    pending(true);
    setError("");
    try {
      onPublished(await post<SalesPriceRuleRevision>(`${path}/publish`, {
        calculation: verified.calculation,
        fingerprint: verified.review.fingerprint,
        rule,
        reason: reason.trim(),
        ...(accepted ? { acceptWarning: true } : {}),
      }));
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        setVerified(undefined);
        setError(L("Die Preis- oder Kostenbasis wurde geändert. Prüfe die Zielrevision erneut.", "The price or cost basis changed. Review the target revision again."));
      } else setError(L("Die Preisrevision konnte nicht freigegeben werden.", "The price revision could not be published."));
    } finally { pending(false); }
  }

  return (
    <div className="work-stack">
      <Alert>{L("Die Mindestmargenregel erfordert eine Prüfung der genauen Zielrevision.", "The minimum margin policy requires review of the exact target revision.")}</Alert>
      {verified && <PricingReviewTerms review={verified.review} currency={rule.currency} L={L} />}
      {verified?.review.outcome === "warning" && <PricingWarningAcknowledgment {...{ accepted, L }} onChange={setAccepted} />}
      {verified && verified.review.outcome !== "blocked" && (
        <label className="grid gap-ods-4">
          <span>{L("Freigabegrund", "Reason for publication")}</span>
          <Input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      <div className="flex flex-wrap gap-ods-8">
        <Button type="button" disabled={busy} onClick={() => void review()}>{L("Zielrevision prüfen", "Review target revision")}</Button>
        {ready && <Button type="button" disabled={busy} onClick={() => void publish()}>{L("Geprüfte Revision freigeben", "Publish reviewed revision")}</Button>}
      </div>
    </div>
  );
}
