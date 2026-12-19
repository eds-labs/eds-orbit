"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import Link from "next/link";
import { RegisterSupplierDialog } from "@/components/erp/register-supplier-dialog";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { patch } from "@/lib/api";
import { packagingConversion } from "@/lib/purchasing-unit";
import { sourceDropshippingSummary } from "@/lib/purchasing-dropshipping";
import type { Locale } from "@/lib/i18n";
import type {
  ArticleSourcingPage,
  SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
import type { ArticleUnit } from "./api";
import { ArticlePriceComparison } from "./article-price-comparison";
import {
  ArticlePurchasePriceDialog,
  ArticleSupplierSourceDialog,
  articlePurchaseError,
  type PurchaseDraftState,
} from "./article-purchase-editor";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-details.module.css";

type Source = ArticleSourcingPage["items"][number];
type SupplierChoice = { id: string; name: string };
type Editor =
  | { kind: "supplier" }
  | { kind: "source"; supplier: SupplierChoice }
  | { kind: "price"; row: Source };
const pageSize = 10;
const cleanDraft: PurchaseDraftState = { dirty: false, saving: false };

function supplierLink(projectId: string, supplierId: string) {
  const query = new URLSearchParams({
    supplier: supplierId,
    section: "sources",
  });
  return `/p/${encodeURIComponent(projectId)}/purchasing?${query}`;
}

export function ArticleSources({
  articleId,
  projectId,
  locale,
  canWrite,
  canReadPrices,
  allowManualEdit,
  baseUnitCode,
  articleUnits,
  compact = false,
  quick = false,
  onPricingChanged,
  onDraftStateChange,
}: {
  articleId: string;
  projectId: string;
  locale: Locale;
  canWrite: boolean;
  canReadPrices: boolean;
  allowManualEdit: boolean;
  baseUnitCode: string | null;
  articleUnits: readonly ArticleUnit[];
  compact?: boolean;
  quick?: boolean;
  onPricingChanged?: () => void;
  onDraftStateChange?: (state: PurchaseDraftState) => void;
}) {
  const de = locale === "de";
  const [page, setPage] = useState(1);
  const [sourcesRevision, setSourcesRevision] = useState(0);
  const [replacement, setReplacement] = useState<{
    row: Source;
    previous: string | null;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState(cleanDraft);
  const [sourceAdded, setSourceAdded] = useState(false);
  const base = `/projects/${encodeURIComponent(projectId)}/purchasing`;
  const sources = useInventoryQuery<ArticleSourcingPage>(
    `${base}/articles/${encodeURIComponent(articleId)}/sources?page=${page}&pageSize=${pageSize}`,
  );
  const reportDraft = useEffectEvent((state: PurchaseDraftState) => {
    onDraftStateChange?.(state);
  });
  const dirty = Boolean(replacement) || draft.dirty;
  const saving = pending || draft.saving;
  useEffect(() => {
    if (compact) reportDraft({ dirty, saving });
  }, [compact, dirty, saving]);
  const updateDraft = useCallback((next: PurchaseDraftState) => {
    setDraft((current) =>
      current.dirty === next.dirty && current.saving === next.saving
        ? current
        : next,
    );
  }, []);

  function changeEditor(next: Editor | null) {
    setEditor(next);
    setDraft(
      next?.kind === "source" ? { dirty: true, saving: false } : cleanDraft,
    );
    if (next?.kind === "supplier") setSourceAdded(false);
  }

  function selectSupplier(id: string, name: string) {
    changeEditor({ kind: "source", supplier: { id, name } });
  }

  function refreshPricing() {
    sources.refresh();
    setSourcesRevision((revision) => revision + 1);
    onPricingChanged?.();
  }

  function sourceCreated(record: SupplierSource, supplier: SupplierChoice) {
    setPage(1);
    setSourceAdded(true);
    refreshPricing();
    if (canReadPrices) {
      changeEditor({
        kind: "price",
        row: {
          ...record,
          supplierName: supplier.name,
          supplierActive: true,
          supplierLeadTimeDays: null,
        },
      });
    } else changeEditor(null);
  }

  async function savePreference() {
    if (!replacement || pending || !canWrite) return;
    const { row, previous } = replacement;
    setPending(true);
    setError(false);
    try {
      await patch(`${base}/suppliers/${row.supplierId}/sources/${row.id}`, {
        version: row.version,
        preference: { preferred: true, expectedPreferredId: previous },
      });
      onPricingChanged?.();
    } catch {
      setError(true);
    } finally {
      sources.refresh();
      setReplacement(null);
      setPending(false);
      setSourcesRevision((revision) => revision + 1);
    }
  }

  const data = compact ? sources.data : sources.fresh;
  const comparison = !quick && canReadPrices && !sources.error && (
    <ArticlePriceComparison
      {...{ articleId, projectId, baseUnitCode, locale, allowManualEdit }}
      sourcesRevision={sourcesRevision}
      articleUnits={articleUnits}
      onCostBasisChanged={onPricingChanged}
    />
  );
  return (
    <div className={styles.stack}>
      {compact && canWrite && !sources.error && (
        <div className="work-actions">
          <Button
            type="button"
            onClick={() => changeEditor({ kind: "supplier" })}
          >
            {de ? "Lieferant hinzufügen" : "Add supplier"}
          </Button>
        </div>
      )}
      {!compact && comparison}
      {sourceAdded && (
        <Alert kind="success">
          {de ? "Bezugsquelle hinzugefügt." : "Supplier source added."}
        </Alert>
      )}
      {error && (
        <Alert kind="error">
          {de
            ? "Die bevorzugte Bezugsquelle konnte nicht geändert werden. Die Liste wurde aktualisiert."
            : "The preferred source could not be changed. The list has been refreshed."}
        </Alert>
      )}
      {sources.error ? (
        <InventoryRequestError
          error={sources.error}
          locale={locale}
          retry={sources.refresh}
        />
      ) : !data ? (
        <Loading
          label={
            de ? "Bezugsquellen werden geladen …" : "Loading supplier sources…"
          }
        />
      ) : (
        <>
          {data.items.length === 0 && (
            <Empty title={de ? "Keine Bezugsquellen" : "No supplier sources"} />
          )}
          <ul className={styles.sourcingList}>
            {data.items.map((row) => {
              const leadTime = row.leadTimeDays ?? row.supplierLeadTimeDays;
              const dropshipping = sourceDropshippingSummary(
                row.dropshipping,
                locale,
              );
              const supplierHref = supplierLink(projectId, row.supplierId);
              return (
                <li key={row.id} className={styles.sourcingRow}>
                  <div className={styles.sourcingIdentity}>
                    <Link href={supplierHref}>{row.supplierName}</Link>
                    <span>
                      {row.supplierSku}
                      {row.supplierLabel && ` · ${row.supplierLabel}`}
                    </span>
                    {!quick && leadTime !== null && (
                      <span>
                        {de ? "Lieferzeit" : "Lead time"}: {leadTime}{" "}
                        {de ? "Kalendertage" : "calendar days"}
                        {row.leadTimeDays === null &&
                          (de
                            ? " · Lieferantenstandard"
                            : " · Supplier default")}
                      </span>
                    )}
                    {!quick && row.packagingUnitCode && (
                      <span>
                        {de ? "Verpackungseinheit" : "Packaging unit"}:{" "}
                        {row.packagingUnit
                          ? `${row.packagingUnit.label} · ${packagingConversion(row.packagingUnit)}`
                          : `${row.packagingUnitCode} · ${de ? "Nicht verfügbar" : "Unavailable"}`}
                      </span>
                    )}
                    {!quick && dropshipping && <span>{dropshipping}</span>}
                    {!quick && row.productUrl && (
                      <a
                        href={row.productUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {de
                          ? "Produkt beim Lieferanten"
                          : "Supplier product page"}
                      </a>
                    )}
                  </div>
                  <div className="work-actions">
                    {compact && canReadPrices && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => changeEditor({ kind: "price", row })}
                      >
                        {canWrite && row.active && row.supplierActive
                          ? de
                            ? "EK-Preise bearbeiten"
                            : "Edit purchase prices"
                          : de
                            ? "EK-Preise anzeigen"
                            : "View purchase prices"}
                      </Button>
                    )}
                    {row.preferred && (
                      <Badge tone="success">
                        {de ? "Bevorzugt" : "Preferred"}
                      </Badge>
                    )}
                    {(!row.active || !row.supplierActive) && (
                      <Badge>{de ? "Archiviert" : "Archived"}</Badge>
                    )}
                    {canWrite &&
                      row.active &&
                      row.supplierActive &&
                      !row.preferred && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={sources.loading}
                          onClick={() =>
                            setReplacement({
                              row,
                              previous: data.preferredSourceId,
                            })
                          }
                          aria-label={
                            de
                              ? `${row.supplierName} bevorzugen`
                              : `Prefer ${row.supplierName}`
                          }
                        >
                          {de ? "Bevorzugen" : "Prefer"}
                        </Button>
                      )}
                  </div>
                </li>
              );
            })}
          </ul>
          {(page > 1 || data.total > pageSize) && (
            <div className="work-actions">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {de ? "Zurück" : "Previous"}
              </Button>
              <span>
                {page} / {Math.max(1, Math.ceil(data.total / pageSize))}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page * pageSize >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {de ? "Weiter" : "Next"}
              </Button>
            </div>
          )}
        </>
      )}
      {compact && comparison && (
        <details>
          <summary>
            {de
              ? "Erweiterter Einkaufspreisvergleich"
              : "Advanced purchase price comparison"}
          </summary>
          {comparison}
        </details>
      )}
      {editor?.kind === "supplier" && canWrite && (
        <RegisterSupplierDialog
          base={base}
          locale={locale}
          selecting
          formatError={articlePurchaseError}
          onClose={() => changeEditor(null)}
          onCreated={({ id, name }) => selectSupplier(id, name)}
          onOpen={selectSupplier}
          onDraftStateChange={updateDraft}
        />
      )}
      {editor?.kind === "source" && (
        <ArticleSupplierSourceDialog
          {...{ articleId, base, locale, canWrite }}
          supplier={editor.supplier}
          onClose={() => changeEditor(null)}
          onCreated={(record) => sourceCreated(record, editor.supplier)}
          onExistingSource={refreshPricing}
          onDraftStateChange={updateDraft}
        />
      )}
      {editor?.kind === "price" && canReadPrices && (
        <ArticlePurchasePriceDialog
          path={`${base}/suppliers/${editor.row.supplierId}/sources/${editor.row.id}`}
          source={editor.row}
          supplierName={editor.row.supplierName}
          supplierHref={supplierLink(projectId, editor.row.supplierId)}
          locale={locale}
          canWrite={canWrite && editor.row.active && editor.row.supplierActive}
          onClose={() => changeEditor(null)}
          onPublished={refreshPricing}
          onDraftStateChange={updateDraft}
        />
      )}
      {replacement && (
        <Modal
          title={
            de ? "Bevorzugte Bezugsquelle festlegen" : "Set preferred source"
          }
          description={
            replacement.previous
              ? de
                ? "Die bisher bevorzugte Bezugsquelle wird ersetzt."
                : "The current preferred source will be replaced."
              : undefined
          }
          onClose={() => {
            if (!pending) setReplacement(null);
          }}
        >
          <div className={styles.stack}>
            <p>
              {replacement.row.supplierName} · {replacement.row.supplierSku}
            </p>
            <div className="work-actions">
              <Button
                type="button"
                disabled={pending || !canWrite}
                onClick={() => void savePreference()}
              >
                {de ? "Speichern" : "Save"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setReplacement(null)}
              >
                {de ? "Abbrechen" : "Cancel"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
