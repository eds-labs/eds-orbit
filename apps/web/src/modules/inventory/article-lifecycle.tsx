"use client";

import { useId, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { ArticleDetail } from "./api";
import { BundleUsage } from "./bundle-panel";
import {
  articleLifecycleImpactPath,
  articleMasterMessage,
  articleStatusTargets,
  changeArticleStatus,
  masterFieldLabel,
  masterValueLabel,
  type ArticleLifecycle,
  type ArticleStatusImpact,
} from "./article-master-api";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-details.module.css";

export function ArticleLifecycleControls({
  article,
  base,
  projectId,
  locale,
  write,
  draftDirty,
  onChanged,
}: {
  article: ArticleDetail;
  base: string;
  projectId: string;
  locale: Locale;
  write: boolean;
  draftDirty: boolean;
  onChanged: (article?: ArticleDetail) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const status = article.master.lifecycle;
  const targets = articleStatusTargets[status] ?? [];
  const [target, setTarget] = useState<ArticleLifecycle | "">("");
  const [review, setReview] = useState<ArticleLifecycle | null>(null);
  const [success, setSuccess] = useState<ArticleLifecycle | null>(null);
  const proposed = target && targets.includes(target) ? target : "";

  return (
    <div className={styles.stack}>
      <div className={styles.actions}>
        <span className="field-label">
          {masterFieldLabel("lifecycle", locale)}
        </span>
        <Badge tone={status === "active" ? "success" : "neutral"}>
          {masterValueLabel(status, locale)}
        </Badge>
      </div>
      {write && targets.length > 0 && (
        <div className={styles.formGrid}>
          <Field>
            <FieldLabel htmlFor={id}>
              {L("Neuer Status", "New status")}
            </FieldLabel>
            <select
              className="input"
              id={id}
              value={proposed}
              disabled={draftDirty}
              onChange={(event) => {
                setSuccess(null);
                setTarget(event.currentTarget.value as ArticleLifecycle | "");
              }}
            >
              <option value="">{L("Status auswählen", "Select status")}</option>
              {targets.map((choice) => (
                <option key={choice} value={choice}>
                  {masterValueLabel(choice, locale)}
                </option>
              ))}
            </select>
          </Field>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={!proposed || draftDirty}
              onClick={() => {
                if (proposed) setReview(proposed);
              }}
            >
              {L("Auswirkungen prüfen", "Review impact")}
            </Button>
          </div>
        </div>
      )}
      {write && draftDirty && (
        <p className="field-hint">
          {L(
            "Speichere oder verwirf deine Änderungen vor dem Statuswechsel.",
            "Save or discard your edits before changing status.",
          )}
        </p>
      )}
      {success && (
        <p role="status">
          {L("Artikelstatus geändert.", "Item status changed.")}
        </p>
      )}
      {review && (
        <LifecycleReview
          target={review}
          article={article}
          base={base}
          projectId={projectId}
          locale={locale}
          draftDirty={draftDirty}
          onClose={() => setReview(null)}
          onStale={() => onChanged()}
          onSaved={(saved) => {
            setSuccess(saved.master.lifecycle);
            setTarget("");
            setReview(null);
            onChanged(saved);
          }}
        />
      )}
    </div>
  );
}

function LifecycleReview({
  target,
  article,
  base,
  projectId,
  locale,
  draftDirty,
  onClose,
  onStale,
  onSaved,
}: {
  target: ArticleLifecycle;
  article: ArticleDetail;
  base: string;
  projectId: string;
  locale: Locale;
  draftDirty: boolean;
  onClose: () => void;
  onStale: () => void;
  onSaved: (article: ArticleDetail) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const query = useInventoryQuery<ArticleStatusImpact>(
    articleLifecycleImpactPath(base, article.id, target),
  );
  const mutation = useMutation();
  const response = query.fresh;
  const stale = response !== null && response.version !== article.version;

  async function apply() {
    if (!response?.allowed || stale || draftDirty) return;
    const saved = await mutation.run(async () => {
      try {
        return await changeArticleStatus(
          base,
          article.id,
          response.version,
          response.target,
        );
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === "ARTICLE_VERSION_CONFLICT") {
            onStale();
            query.refresh();
          }
          throw new Error(articleMasterMessage(error.code, locale));
        }
        throw error;
      }
    });
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      title={L("Statuswechsel prüfen", "Review status change")}
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <div className={styles.stack}>
        <p>
          {masterValueLabel(article.master.lifecycle, locale)} →{" "}
          {masterValueLabel(target, locale)}
        </p>
        {query.loading && (
          <Loading
            label={L("Auswirkungen werden geprüft …", "Checking impact…")}
          />
        )}
        {query.error && (
          <InventoryRequestError
            error={query.error}
            retry={query.refresh}
            locale={locale}
          />
        )}
        {response && (
          <>
            <ImpactSummary impact={response.impact} locale={locale} />
            {response.blockers.includes("INVENTORY_BOM_COMPONENT_IN_USE") && (
              <BundleUsage articleId={article.id} base={base} locale={locale} projectId={projectId} />
            )}
            {!response.allowed && (
              <Alert kind="error">
                <ul>
                  {response.blockers.map((code) => (
                    <li key={code}>{articleMasterMessage(code, locale)}</li>
                  ))}
                </ul>
              </Alert>
            )}
          </>
        )}
        {stale && (
          <Alert kind="warning">
            <p>{articleMasterMessage("ARTICLE_VERSION_CONFLICT", locale)}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onStale();
                query.refresh();
              }}
            >
              {L("Erneut prüfen", "Review again")}
            </Button>
          </Alert>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={mutation.pending}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button
            type="button"
            disabled={
              !response?.allowed || stale || draftDirty || mutation.pending
            }
            onClick={() => void apply()}
          >
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : L("Statuswechsel bestätigen", "Confirm status change")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ImpactSummary({
  impact,
  locale,
}: {
  impact: ArticleStatusImpact["impact"];
  locale: Locale;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const format = new Intl.NumberFormat(locale);
  const facts = [
    [L("Lagerpositionen", "Stock positions"), impact.positions],
    [
      L("Positionen mit Bestand", "Positions with balances"),
      impact.nonzeroPositions,
    ],
    [L("Reservierte Menge", "Reserved quantity"), impact.reservations],
    [
      L(
        "Bestätigte Angebote ohne Auftrag",
        "Accepted offers awaiting an order",
      ),
      impact.pendingAcceptedOffers,
    ],
    [L("Offene Aufträge", "Open orders"), impact.openOrders],
    [
      L("Ausstehende Lieferungen", "Pending deliveries"),
      impact.pendingDeliveries,
    ],
    [L("Sendungen", "Shipments"), impact.shipments],
    [L("Belegreferenzen", "Document references"), impact.documentReferences],
  ] as const;
  return (
    <dl
      className={styles.facts}
      aria-label={L(
        "Auswirkungen auf bestehende Vorgänge",
        "Impact on existing operations",
      )}
    >
      {facts.map(([label, count]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{format.format(count)}</dd>
        </div>
      ))}
      <div>
        <dt>{L("Teil einer Variantengruppe", "Part of a variant group")}</dt>
        <dd>{impact.variantMembership ? L("Ja", "Yes") : L("Nein", "No")}</dd>
      </div>
    </dl>
  );
}
