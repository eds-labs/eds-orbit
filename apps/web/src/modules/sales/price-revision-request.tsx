"use client";

import { Alert, Button } from "@/components/ui/primitives";
import type { ActionRequestRenderer } from "@/platform/assistant/extensions";
import { salesMcpPricingApproval } from "../../../../../packages/schemas/src/sales-mcp-pricing";

const copy = {
  en: {
    fixed: "Publish a Sales fixed price",
    list: "Publish a price-list rename",
    invalid:
      "The exact price revision could not be displayed. Reject this request and ask for a new proposal.",
    prior: "Previously recorded value",
    proposed: "Proposed value",
    article: "Article ID",
    target: "Rule ID",
    listId: "Price list ID",
    code: "Price list code",
    date: "Validity",
    indefinite: "Open-ended",
    reason: "Reason",
    evidence: "Preview fingerprint",
    revision: "Reviewed revision",
    fresh: "New rule",
    approve: "Publish revision",
    reject: "Reject",
  },
  de: {
    fixed: "Verkaufspreis veröffentlichen",
    list: "Umbenennung der Preisliste veröffentlichen",
    invalid:
      "Die genaue Preisrevision konnte nicht angezeigt werden. Lehne die Anfrage ab und lass einen neuen Vorschlag erstellen.",
    prior: "Bisheriger Wert",
    proposed: "Vorgeschlagener Wert",
    article: "Artikel-ID",
    target: "Regel-ID",
    listId: "Preislisten-ID",
    code: "Preislistencode",
    date: "Gültigkeit",
    indefinite: "Unbefristet",
    reason: "Begründung",
    evidence: "Vorschau-Fingerprint",
    revision: "Geprüfte Revision",
    fresh: "Neue Regel",
    approve: "Revision veröffentlichen",
    reject: "Ablehnen",
  },
} as const;

export const salesPriceRevisionRenderer: ActionRequestRenderer = {
  accepts: () => true,
  component: ({ item, de, pending, decide }) => {
    const t = de ? copy.de : copy.en;
    const parsed = salesMcpPricingApproval.safeParse(item.summary?.pricing);
    const reject = (
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => decide("reject")}
      >
        {t.reject}
      </Button>
    );
    if (!parsed.success) {
      return (
        <article className="action-request">
          <Alert kind="error">{t.invalid}</Alert>
          {reject}
        </article>
      );
    }
    const revision = parsed.data;
    const fixed = revision.kind === "fixed_price";
    const dates = fixed ? revision.rule : revision.list;
    const price = (value: string) =>
      fixed
        ? `${value} ${revision.rule.currency} / ${revision.rule.unitCode}`
        : value;
    const fields = [
      ...(fixed
        ? [
            [t.article, revision.rule.articleId],
            [t.target, revision.rule.ruleId],
            [t.listId, revision.rule.listId],
          ]
        : [
            [t.listId, revision.list.listId],
            [t.code, revision.list.code],
          ]),
      [
        t.revision,
        revision.before
          ? `${revision.before.version} · ${revision.before.id}`
          : t.fresh,
      ],
      [t.prior, revision.before ? price(revision.before.value) : "—"],
      [t.proposed, price(fixed ? revision.rule.value.net : revision.list.name)],
      [t.date, `${dates.validFrom} – ${dates.validUntil ?? t.indefinite}`],
      [t.reason, revision.reason],
      [t.evidence, revision.fingerprint],
    ];
    return (
      <article className="action-request">
        <h3>{fixed ? t.fixed : t.list}</h3>
        <dl className="approval-fields">
          {fields.map(([label, value]) => (
            <div className="break-all" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="form-actions">
          <Button disabled={pending} onClick={() => decide("approve")}>
            {t.approve}
          </Button>
          {reject}
        </div>
      </article>
    );
  },
};
