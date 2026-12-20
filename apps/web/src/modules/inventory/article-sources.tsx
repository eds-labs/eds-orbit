"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { SupplierSelectionForm } from "@/components/erp/register-supplier-dialog";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { patch } from "@/lib/api";
import { packagingConversion } from "@/lib/purchasing-unit";
import { sourceDropshippingSummary } from "@/lib/purchasing-dropshipping";
import type { Locale } from "@/lib/i18n";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { ArticleSourcingPage } from "../../../../../packages/schemas/src/purchasing";
import type { ArticleUnit } from "./api";
import { ArticlePriceComparison } from "./article-price-comparison";
import {
  ArticleSupplierPrices,
  ArticleSupplierSourceForm,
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
  | { kind: "price"; sourceId: string; priceId?: string }
  | { kind: "sku"; sourceId: string };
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
  canPublishPrices = canWrite,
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
  canPublishPrices?: boolean;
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
    reportDraft({ dirty, saving });
  }, [dirty, saving]);
  const updateDraft = useCallback((next: PurchaseDraftState) => {
    setDraft((current) =>
      current.dirty === next.dirty && current.saving === next.saving
        ? current
        : next,
    );
  }, []);

  function changeEditor(next: Editor | null) {
    setEditor(next);
    setDraft(cleanDraft);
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

  function sourceCreated() {
    setPage(1);
    setSourceAdded(true);
    refreshPricing();
    changeEditor(null);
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
  const controlsBusy = Boolean(editor || replacement || pending);
  const choosingSupplier = editor?.kind === "supplier";
  const selectedSupplier = editor?.kind === "source" ? editor.supplier : null;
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
      {canWrite && !sources.error && (
        <div className="work-actions">
          <Button
            type="button"
            disabled={controlsBusy || !sources.fresh}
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
              const sourcePath = `${base}/suppliers/${row.supplierId}/sources/${row.id}`;
              const editSource = canWrite && row.active && row.supplierActive;
              const editPrices =
                canPublishPrices && row.active && row.supplierActive;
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
                          ? `${formatPriceUnit(row.packagingUnit.unitCode, locale, row.packagingUnit)} · ${packagingConversion(row.packagingUnit, locale)}`
                          : `${formatPriceUnit(row.packagingUnitCode, locale)} · ${de ? "Nicht verfügbar" : "Unavailable"}`}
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
                    {compact && editSource && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={controlsBusy || sources.loading}
                        onClick={() =>
                          changeEditor({ kind: "sku", sourceId: row.id })
                        }
                      >
                        {de ? "Artikelnummer bearbeiten" : "Edit item number"}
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
                          disabled={controlsBusy || sources.loading}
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
                  {((compact && canReadPrices) ||
                    (editor?.kind === "sku" && editor.sourceId === row.id)) && (
                    <div className="basis-full min-w-0">
                      {editor?.kind === "sku" && editor.sourceId === row.id && (
                        <ArticleSourceSku
                          path={sourcePath}
                          row={row}
                          locale={locale}
                          onDraftStateChange={updateDraft}
                          onClose={() => changeEditor(null)}
                          onSaved={() => {
                            changeEditor(null);
                            refreshPricing();
                          }}
                          canWrite={editSource}
                        />
                      )}
                      {compact && canReadPrices && (
                        <ArticleSupplierPrices
                          path={sourcePath}
                          source={row}
                          supplierName={row.supplierName}
                          supplierHref={supplierHref}
                          locale={locale}
                          canWrite={editPrices}
                          editing={
                            editor?.kind === "price" &&
                            editor.sourceId === row.id
                          }
                          openingPriceId={
                            editor?.kind === "price" &&
                            editor.sourceId === row.id
                              ? editor.priceId
                              : undefined
                          }
                          allowOpen={!controlsBusy && !sources.loading}
                          onEdit={(priceId) =>
                            changeEditor({
                              kind: "price",
                              sourceId: row.id,
                              priceId,
                            })
                          }
                          onClose={() => changeEditor(null)}
                          onPublished={refreshPricing}
                          onDraftStateChange={updateDraft}
                        />
                      )}
                    </div>
                  )}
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
                disabled={controlsBusy || page === 1}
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
                disabled={controlsBusy || page * pageSize >= data.total}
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
      {(choosingSupplier || selectedSupplier) && canWrite && (
        <Modal
          closeLabel={de ? "Dialog schließen" : "Close dialog"}
          title={
            selectedSupplier
              ? de
                ? "Bezugsquelle hinzufügen"
                : "Add supplier source"
              : de
                ? "Lieferant hinzufügen"
                : "Add supplier"
          }
          description={selectedSupplier?.name}
          onClose={() => {
            if (!saving) changeEditor(null);
          }}
        >
          {selectedSupplier ? (
            <ArticleSupplierSourceForm
              {...{ articleId, base, locale, canWrite }}
              supplier={selectedSupplier}
              onClose={() => changeEditor(null)}
              onBack={() => changeEditor({ kind: "supplier" })}
              onCreated={sourceCreated}
              canPublishPrice={canReadPrices && canPublishPrices}
              preferredSourceId={data?.preferredSourceId ?? null}
              onExistingSource={refreshPricing}
              onDraftStateChange={updateDraft}
            />
          ) : (
            <SupplierSelectionForm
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
        </Modal>
      )}
      {replacement && (
        <Modal
          closeLabel={de ? "Dialog schließen" : "Close dialog"}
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

function ArticleSourceSku({
  path,
  row,
  locale,
  canWrite,
  onClose,
  onSaved,
  onDraftStateChange,
}: {
  path: string;
  row: Source;
  locale: Locale;
  canWrite: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDraftStateChange: (state: PurchaseDraftState) => void;
}) {
  const de = locale === "de";
  const [sku, setSku] = useState(row.supplierSku);
  const [version] = useState(row.version);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const posting = useRef(false);
  const dirty = sku.trim() !== row.supplierSku;

  useEffect(() => {
    onDraftStateChange({ dirty, saving: pending });
  }, [dirty, pending, onDraftStateChange]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || !sku.trim() || posting.current || !canWrite) return;
    posting.current = true;
    setPending(true);
    setError(null);
    try {
      await patch(path, { supplierSku: sku.trim(), version });
      onSaved();
    } catch (reason) {
      setError(reason);
    } finally {
      posting.current = false;
      setPending(false);
    }
  }

  return (
    <form className={styles.stack} onSubmit={submit}>
      <label className="grid gap-1">
        <span className="field-label">
          {de ? "Lieferantenartikelnummer" : "Supplier item number"}
        </span>
        <Input
          required
          maxLength={160}
          value={sku}
          disabled={pending || !canWrite}
          onChange={(event) => setSku(event.target.value)}
        />
      </label>
      {Boolean(error) && (
        <Alert kind="error">{articlePurchaseError(error, locale)}</Alert>
      )}
      <div className="work-actions">
        <Button
          type="submit"
          disabled={pending || !canWrite || !dirty || !sku.trim()}
        >
          {de ? "Artikelnummer speichern" : "Save item number"}
        </Button>
        <Button
          type="button"
          disabled={pending}
          variant="outline"
          onClick={onClose}
        >
          {de ? "Abbrechen" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
