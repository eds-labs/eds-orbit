"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { patch, post } from "@/lib/api";
import { packagingConversion } from "@/lib/purchasing-unit";
import { sourceDropshippingSummary } from "@/lib/purchasing-dropshipping";
import type { Locale } from "@/lib/i18n";
import type {
  PurchasingArticle,
  SourcePackagingUnit,
  Supplier,
  SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
import {
  label,
  purchasingError,
  useScopedResource,
  type Page,
} from "./requests";
import { SupplierPricesDialog } from "./supplier-prices";
import {
  SourceDropshippingFields,
  sourceDropshippingError,
  useSourceDropshippingEditor,
} from "./supplier-source-dropshipping";
import { supplierSourcesTable } from "../../../../../packages/studio/src/purchasing-supplier";
import { SupplierEmbeddedTable } from "./supplier-embedded-table";
import styles from "./supplier-workspace.module.css";

function Pagination({
  page,
  hasNext,
  onChange,
  locale,
}: {
  page: number;
  hasNext: boolean;
  onChange: (page: number) => void;
  locale: Locale;
}) {
  const L = label(locale);
  return (
    <div className={styles.actions}>
      <Button
        type="button"
        variant="outline"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        {L("Zurück", "Previous")}
      </Button>
      <span>{page}</span>
      <Button
        type="button"
        variant="outline"
        disabled={!hasNext}
        onClick={() => onChange(page + 1)}
      >
        {L("Weiter", "Next")}
      </Button>
    </div>
  );
}

export function SupplierSources({
  base,
  supplier,
  canWrite,
  canReadPrices,
  studioEnabled = false,
}: {
  base: string;
  supplier: Supplier;
  canWrite: boolean;
  canReadPrices: boolean;
  studioEnabled?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const L = label(locale);
  const path = `${base}/suppliers/${supplier.id}/sources`;
  const [page, setPage] = useState(1);
  const [prices, setPrices] = useState<SupplierSource | null>(null);
  const [editor, setEditor] = useState<{
    source: SupplierSource | null;
  } | null>(null);
  const list = useScopedResource<Page<SupplierSource>>(`${path}?page=${page}`);
  const onSaved = () => {
    setEditor(null);
    list.refresh();
  };
  if (list.error)
    return <Alert kind="error">{purchasingError(list.error, locale)}</Alert>;
  if (list.loading || !list.data)
    return <Loading label={L("Lädt …", "Loading…")} />;
  return (
    <div className={styles.stack}>
      {canWrite && supplier.active && (
        <div>
          <Button type="button" onClick={() => setEditor({ source: null })}>
            {L("Bezugsquelle anlegen", "Add source")}
          </Button>
        </div>
      )}
      {list.data.items.length === 0 && (
        <Empty title={L("Keine Bezugsquellen", "No supplier sources")} />
      )}
      {list.data.items.length > 0 && (
        <SupplierEmbeddedTable
          enabled={studioEnabled}
          definition={supplierSourcesTable}
          supplierId={supplier.id}
          section="sources"
          rows={list.data.items}
          rowId={(row) => row.id}
          cell={(row, id) => {
            switch (id) {
              case "supplierSku":
                return (
                  <div className={styles.stack}>
                    <strong>{row.supplierSku}</strong>
                    {(canReadPrices || canWrite) && (
                      <div className={styles.actions}>
                        {canReadPrices && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPrices(row)}
                          >
                            {L("Preise", "Prices")}
                          </Button>
                        )}
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setEditor({ source: row })}
                            aria-label={`${L("Bezugsquelle bearbeiten", "Edit source")} ${row.supplierSku}`}
                          >
                            {L("Bearbeiten", "Edit")}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              case "article":
                return (
                  <Link
                    href={`/p/${encodeURIComponent(project.id)}/inventory/articles/${row.article.id}`}
                  >
                    {row.article.sku} · {row.article.name}
                  </Link>
                );
              case "supplierLabel":
                return row.supplierLabel;
              case "leadTimeDays": {
                const days = row.leadTimeDays ?? supplier.defaultLeadTimeDays;
                return days === null
                  ? null
                  : `${days} ${L("Kalendertage", "calendar days")}${row.leadTimeDays === null ? L(" · Lieferantenstandard", " · Supplier default") : ""}`;
              }
              case "packagingUnit": {
                if (row.packagingUnit)
                  return `${row.packagingUnit.label} · ${packagingConversion(row.packagingUnit)}`;
                return row.packagingUnitCode
                  ? `${row.packagingUnitCode} · ${L("Nicht verfügbar", "Unavailable")}`
                  : null;
              }
              case "dropshipping":
                return sourceDropshippingSummary(row.dropshipping, locale);
              case "productUrl":
                return row.productUrl ? (
                  <a
                    href={row.productUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {L("Produkt beim Lieferanten", "Supplier product page")}
                  </a>
                ) : null;
              case "status":
                return (
                  <div className={styles.actions}>
                    {row.preferred && (
                      <Badge tone="success">
                        {L("Bevorzugt", "Preferred")}
                      </Badge>
                    )}
                    <Badge tone={row.active ? "success" : "neutral"}>
                      {row.active
                        ? L("Aktiv", "Active")
                        : L("Archiviert", "Archived")}
                    </Badge>
                  </div>
                );
              default:
                return null;
            }
          }}
          fallback={
            <ul className={styles.sourceList}>
              {list.data.items.map((row) => {
                const leadTime =
                  row.leadTimeDays ?? supplier.defaultLeadTimeDays;
                const dropshipping = sourceDropshippingSummary(
                  row.dropshipping,
                  locale,
                );
                return (
                  <li key={row.id} className={styles.sourceRow}>
                    <div className={styles.field}>
                      <Link
                        href={`/p/${encodeURIComponent(project.id)}/inventory/articles/${row.article.id}`}
                      >
                        {row.article.name}
                      </Link>
                      <span>
                        {row.article.sku} · {row.supplierSku}
                        {row.supplierLabel && ` · ${row.supplierLabel}`}
                      </span>
                      {leadTime !== null && (
                        <span>
                          {L("Lieferzeit", "Lead time")}: {leadTime}{" "}
                          {L("Kalendertage", "calendar days")}
                          {row.leadTimeDays === null &&
                            L(" · Lieferantenstandard", " · Supplier default")}
                        </span>
                      )}
                      {row.packagingUnitCode && (
                        <span>
                          {L("Verpackungseinheit", "Packaging unit")}:{" "}
                          {row.packagingUnit
                            ? `${row.packagingUnit.label} · ${packagingConversion(row.packagingUnit)}`
                            : `${row.packagingUnitCode} · ${L("Nicht verfügbar", "Unavailable")}`}
                        </span>
                      )}
                      {dropshipping && <span>{dropshipping}</span>}
                      {row.productUrl && (
                        <a
                          href={row.productUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {L(
                            "Produkt beim Lieferanten",
                            "Supplier product page",
                          )}
                        </a>
                      )}
                    </div>
                    <div className={styles.actions}>
                      {row.preferred && (
                        <Badge tone="success">
                          {L("Bevorzugt", "Preferred")}
                        </Badge>
                      )}
                      {!row.active && (
                        <Badge>{L("Archiviert", "Archived")}</Badge>
                      )}
                      {canReadPrices && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setPrices(row)}
                        >
                          {L("Preise", "Prices")}
                        </Button>
                      )}
                      {canWrite && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setEditor({ source: row })}
                          aria-label={`${L("Bezugsquelle bearbeiten", "Edit source")} ${row.supplierSku}`}
                        >
                          {L("Bearbeiten", "Edit")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          }
        />
      )}

      {(page > 1 || list.data.total > list.data.pageSize) && (
        <Pagination
          locale={locale}
          page={page}
          hasNext={list.data.total > page * list.data.pageSize}
          onChange={setPage}
        />
      )}
      {prices && canReadPrices && (
        <SupplierPricesDialog
          key={prices.id}
          path={`${path}/${prices.id}`}
          source={prices}
          supplierActive={supplier.active}
          canPublish={canWrite}
          locale={locale}
          onClose={() => {
            setPrices(null);
            list.refresh();
          }}
        />
      )}
      {editor?.source && (
        <EditSourceDialog
          key={editor.source.id}
          {...{ base, path, locale, supplier, onSaved }}
          source={editor.source}
          onClose={() => setEditor(null)}
        />
      )}
      {editor && !editor.source && (
        <CreateSourceDialog
          {...{ base, path, locale, supplier, onSaved }}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  );
}

type SourceDetailsDraft = { leadTimeDays: string; productUrl: string };

function sourceDetails(draft: SourceDetailsDraft) {
  return {
    leadTimeDays: draft.leadTimeDays === "" ? null : Number(draft.leadTimeDays),
    productUrl: draft.productUrl.trim() || null,
  };
}

function SourceDetailsFields({
  draft,
  onChange,
  locale,
  disabled,
}: {
  draft: SourceDetailsDraft;
  onChange: (draft: SourceDetailsDraft) => void;
  locale: Locale;
  disabled: boolean;
}) {
  const L = label(locale);
  return (
    <>
      <label className={styles.field}>
        <span className="field-label">
          {L("Lieferzeit in Kalendertagen", "Lead time in calendar days")}
        </span>
        <Input
          type="number"
          min={0}
          max={2_147_483_647}
          step={1}
          value={draft.leadTimeDays}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...draft, leadTimeDays: event.target.value })
          }
        />
      </label>
      <label className={styles.field}>
        <span className="field-label">{L("Produktlink", "Product link")}</span>
        <Input
          type="url"
          value={draft.productUrl}
          maxLength={2048}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...draft, productUrl: event.target.value })
          }
        />
      </label>
    </>
  );
}

function PackagingPicker({
  base,
  articleId,
  value,
  onChange,
  disabled,
  locale,
}: {
  base: string;
  articleId: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  locale: Locale;
}) {
  const L = label(locale);
  const options = useScopedResource<{ items: SourcePackagingUnit[] }>(
    articleId ? `${base}/articles/${articleId}/packaging-options` : null,
  );
  const items = options.data?.items ?? [];
  const selected = items.find(({ unitCode }) => unitCode === value);
  return (
    <div className={styles.field}>
      <label className={styles.field}>
        <span className="field-label">
          {L("Verpackungseinheit", "Packaging unit")}
        </span>
        <select
          className="input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled || !articleId || (options.loading && !value)}
        >
          <option value="">
            {L(
              "Keine bevorzugte Verpackungseinheit",
              "No preferred packaging unit",
            )}
          </option>
          {value && !selected && (
            <option value={value} disabled>
              {value} ·{" "}
              {options.loading
                ? L("Lädt …", "Loading…")
                : L("Nicht verfügbar", "Unavailable")}
            </option>
          )}
          {items.map((item) => (
            <option key={item.unitCode} value={item.unitCode}>
              {item.label} · {packagingConversion(item)}
            </option>
          ))}
        </select>
      </label>
      {options.error && !value && (
        <span>
          {L(
            "Verpackungseinheiten sind für diesen Artikel nicht verfügbar.",
            "Packaging units are unavailable for this item.",
          )}
        </span>
      )}
    </div>
  );
}

function CreateSourceDialog({
  base,
  path,
  supplier,
  locale,
  onClose,
  onSaved,
}: {
  base: string;
  path: string;
  supplier: Supplier;
  locale: Locale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [articleId, setArticleId] = useState("");
  const [packagingUnitCode, setPackagingUnitCode] = useState("");
  const [supplierSku, setSku] = useState("");
  const [supplierLabel, setLabel] = useState("");
  const [details, setDetails] = useState<SourceDetailsDraft>({
    leadTimeDays: "",
    productUrl: "",
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dropshipping = useSourceDropshippingEditor({
    path: `${base}/suppliers/${supplier.id}/dropshipping`,
    active: supplier.active && Boolean(articleId),
  });
  const pathQuery = new URLSearchParams({ q, page: String(page) });
  const articles = useScopedResource<Page<PurchasingArticle>>(
    `${base}/articles?${pathQuery}`,
  );

  function selectArticle(id: string) {
    setArticleId(id);
    setPackagingUnitCode("");
    dropshipping.reset();
  }

  function changePage(next: number) {
    selectArticle("");
    setPage(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !articleId || !supplierSku.trim() || !dropshipping.canSave)
      return;
    setPending(true);
    setError(null);
    try {
      await post(path, {
        articleId,
        supplierSku,
        supplierLabel: supplierLabel.trim() || null,
        ...(packagingUnitCode && { packagingUnitCode }),
        ...(dropshipping.changes && { dropshipping: dropshipping.changes }),
        ...sourceDetails(details),
      });
      onSaved();
    } catch (reason) {
      dropshipping.recheckAfter(reason);
      setError(sourceDropshippingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Bezugsquelle anlegen", "Add source")}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div className={styles.stack}>
        <form
          className={styles.search}
          onSubmit={(event) => {
            event.preventDefault();
            changePage(1);
            setQ(query.trim());
          }}
        >
          <label className={styles.field}>
            <span className="field-label">
              {L("Artikel suchen", "Find item")}
            </span>
            <Input
              value={query}
              maxLength={120}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <Button type="submit" variant="outline" disabled={pending}>
            {L("Suchen", "Search")}
          </Button>
        </form>
        {articles.error && (
          <Alert kind="error">{purchasingError(articles.error, locale)}</Alert>
        )}
        {articles.loading && <Loading label={L("Lädt …", "Loading…")} />}
        {!articles.loading && articles.data?.items.length === 0 && (
          <Alert>
            {L(
              "Keine einkaufbaren Artikel gefunden.",
              "No purchasable items found.",
            )}
          </Alert>
        )}
        <form className={styles.stack} onSubmit={submit}>
          <label className={styles.field}>
            <span className="field-label">{L("Artikel", "Item")}</span>
            <select
              className="input"
              disabled={pending || articles.loading}
              value={articleId}
              required
              onChange={(event) => selectArticle(event.target.value)}
            >
              <option value="">
                {L("Artikel auswählen", "Select an item")}
              </option>
              {articles.data?.items.map((article) => (
                <option value={article.id} key={article.id}>
                  {article.sku} · {article.name}
                </option>
              ))}
            </select>
          </label>
          {(page > 1 ||
            (articles.data?.total ?? 0) > (articles.data?.pageSize ?? 30)) && (
            <Pagination
              {...{ page, locale }}
              onChange={changePage}
              hasNext={
                !!articles.data &&
                articles.data.total > page * articles.data.pageSize
              }
            />
          )}
          <label className={styles.field}>
            <span className="field-label">
              {L("Lieferantenartikelnummer", "Supplier item number")}
            </span>
            <Input
              required
              value={supplierSku}
              maxLength={160}
              onChange={(event) => setSku(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Bezeichnung beim Lieferanten", "Supplier item name")}
            </span>
            <Input
              value={supplierLabel}
              maxLength={240}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <PackagingPicker
            {...{ base, articleId, locale }}
            value={packagingUnitCode}
            onChange={setPackagingUnitCode}
            disabled={pending}
          />
          <SourceDetailsFields
            draft={details}
            onChange={setDetails}
            locale={locale}
            disabled={pending}
          />
          <SourceDropshippingFields
            editor={dropshipping}
            disabled={pending}
            locale={locale}
          />
          {error && <Alert kind="error">{error}</Alert>}
          <div className={styles.actions}>
            <Button
              type="submit"
              disabled={
                pending ||
                !articleId ||
                !supplierSku.trim() ||
                !dropshipping.canSave
              }
            >
              {L("Anlegen", "Create")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

function EditSourceDialog({
  base,
  path,
  supplier,
  source,
  locale,
  onClose,
  onSaved,
}: {
  base: string;
  path: string;
  supplier: Supplier;
  source: SupplierSource;
  locale: Locale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [name, setName] = useState(source.supplierLabel ?? "");
  const [packagingUnitCode, setPackagingUnitCode] = useState(
    source.packagingUnitCode ?? "",
  );
  const packagingChanged =
    packagingUnitCode !== (source.packagingUnitCode ?? "");
  const [details, setDetails] = useState<SourceDetailsDraft>({
    leadTimeDays: source.leadTimeDays?.toString() ?? "",
    productUrl: source.productUrl ?? "",
  });
  const detailValues = sourceDetails(details);
  const detailsChanged =
    detailValues.leadTimeDays !== source.leadTimeDays ||
    detailValues.productUrl !== source.productUrl;
  const [active, setActive] = useState(source.active);
  const [preferred, setPreferred] = useState(source.preferred);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dropshipping = useSourceDropshippingEditor({
    path: `${base}/suppliers/${supplier.id}/dropshipping`,
    active: active && supplier.active,
    initial: source.dropshipping,
  });
  const current = useScopedResource<{ preferredSourceId: string | null }>(
    `${base}/articles/${source.article.id}/sources?pageSize=1`,
  );
  const dirty =
    name.trim() !== (source.supplierLabel ?? "") ||
    detailsChanged ||
    packagingChanged ||
    Boolean(dropshipping.changes) ||
    active !== source.active ||
    preferred !== source.preferred;
  const needsPreference = preferred && !source.preferred;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (
      pending ||
      !dirty ||
      !dropshipping.canSave ||
      (needsPreference && !current.data)
    )
      return;
    setError(null);
    setPending(true);
    try {
      await patch(`${path}/${source.id}`, {
        version: source.version,
        ...(detailsChanged ? detailValues : {}),
        ...(packagingChanged
          ? { packagingUnitCode: packagingUnitCode || null }
          : {}),
        ...(active !== source.active ? { active } : {}),
        ...(dropshipping.changes && { dropshipping: dropshipping.changes }),
        ...(name.trim() !== (source.supplierLabel ?? "")
          ? { supplierLabel: name.trim() || null }
          : {}),
        ...(needsPreference
          ? {
              preference: {
                preferred: true,
                expectedPreferredId: current.data!.preferredSourceId,
              },
            }
          : source.preferred && !preferred
            ? { preference: { preferred: false } }
            : {}),
      });
      onSaved();
    } catch (reason) {
      dropshipping.recheckAfter(reason);
      setError(sourceDropshippingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Bezugsquelle bearbeiten", "Edit source")}
      description={`${source.article.name} · ${source.supplierSku}`}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <label className={styles.field}>
          <span className="field-label">
            {L("Bezeichnung beim Lieferanten", "Supplier item name")}
          </span>
          <Input
            value={name}
            maxLength={240}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <PackagingPicker
          {...{ base, locale }}
          articleId={source.article.id}
          value={packagingUnitCode}
          onChange={setPackagingUnitCode}
          disabled={pending}
        />
        <SourceDetailsFields
          draft={details}
          onChange={setDetails}
          locale={locale}
          disabled={pending}
        />
        <label>
          <input
            type="checkbox"
            checked={active}
            disabled={!supplier.active && !source.active}
            onChange={(event) => {
              const next = event.target.checked;
              setActive(next);
              if (!next) setPreferred(false);
            }}
          />{" "}
          {L("Aktiv", "Active")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={preferred}
            disabled={
              !active || !supplier.active || current.loading || !!current.error
            }
            onChange={(event) => setPreferred(event.target.checked)}
          />{" "}
          {L("Bevorzugte Bezugsquelle", "Preferred source")}
        </label>
        <SourceDropshippingFields
          editor={dropshipping}
          disabled={pending}
          locale={locale}
        />
        {needsPreference && current.data?.preferredSourceId && (
          <Alert>
            {L(
              "Diese Auswahl ersetzt die bisher bevorzugte Bezugsquelle.",
              "This choice replaces the current preferred source.",
            )}
          </Alert>
        )}
        {current.error && (
          <Alert kind="error">{purchasingError(current.error, locale)}</Alert>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button
            type="submit"
            disabled={
              pending ||
              !dirty ||
              !dropshipping.canSave ||
              (needsPreference && !current.data)
            }
          >
            {L("Speichern", "Save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
