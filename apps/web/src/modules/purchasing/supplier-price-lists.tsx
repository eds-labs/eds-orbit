"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { post, ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { z } from "zod";
import {
  type SupplierSource,
  type priceOptions,
} from "../../../../../packages/schemas/src/purchasing";
import {
  publishPriceListEdition,
  type PriceListEdition,
  type PriceListEditionPage,
  type PublishPriceListEdition,
} from "../../../../../packages/schemas/src/purchasing-price-lists";
import {
  emptyPriceConditions,
  priceDecimalPattern,
  priceConditionsDraft,
  serializePriceConditions,
  SupplierPriceConditions,
  SupplierPriceConditionsEditor,
  type PriceConditionsDraft,
} from "@/components/erp/supplier-price-conditions";
import {
  label,
  purchasingError,
  useScopedResource,
  type Page,
} from "./requests";
import { supplierPriceListsTable } from "../../../../../packages/studio/src/purchasing-supplier";
import { SupplierEmbeddedTable } from "./supplier-embedded-table";
import styles from "./supplier-workspace.module.css";

type Line = {
  source: SupplierSource;
  unitCode: string;
  net: string;
  conditions: PriceConditionsDraft;
};
const editionPageSize = 10;
const sourcePageSize = 30;

function editionError(error: unknown, locale: Locale) {
  const L = label(locale);
  if (error instanceof ApiError) {
    if (error.code === "PRICE_LIST_REVISION_CONFLICT")
      return L(
        "Die Liste wurde inzwischen geändert. Öffne ihre aktuelle Fassung.",
        "This list has changed. Open its current edition.",
      );
    if (error.code === "PRICE_LIST_CURRENCY_CONFLICT")
      return L(
        "Die Währung einer Preisliste bleibt über alle Fassungen gleich.",
        "A price list keeps the same currency across editions.",
      );
  }
  return purchasingError(error, locale);
}

function Pager({
  page,
  total,
  pageSize,
  change,
  locale,
}: {
  page: number;
  total: number;
  pageSize: number;
  change: (page: number) => void;
  locale: Locale;
}) {
  if (page === 1 && total <= pageSize) return null;
  const L = label(locale);
  return (
    <div className={styles.actions}>
      <Button
        type="button"
        variant="outline"
        disabled={page === 1}
        onClick={() => change(page - 1)}
      >
        {L("Zurück", "Previous")}
      </Button>
      <span>
        {page} / {Math.max(1, Math.ceil(total / pageSize))}
      </span>
      <Button
        type="button"
        variant="outline"
        disabled={page * pageSize >= total}
        onClick={() => change(page + 1)}
      >
        {L("Weiter", "Next")}
      </Button>
    </div>
  );
}

export function SupplierPriceLists({
  base,
  supplierId,
  canPublish,
  visible,
  studioEnabled = false,
}: {
  base: string;
  supplierId: string;
  canPublish: boolean;
  visible: boolean;
  studioEnabled?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const L = label(locale);
  const scope = `${base}/suppliers/${supplierId}`;
  const path = `${scope}/price-lists`;
  const [page, setPage] = useState(1);
  const [codeFilter, setCodeFilter] = useState("");
  const [appliedCodeFilter, setAppliedCodeFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{
    previous: PriceListEdition | null;
  } | null>(null);
  const editions = useScopedResource<PriceListEditionPage>(
    visible
      ? `${path}?${new URLSearchParams({
          page: String(page),
          pageSize: String(editionPageSize),
          ...(appliedCodeFilter && { code: appliedCodeFilter }),
        })}`
      : null,
  );
  const detail = useScopedResource<PriceListEdition>(
    visible && selectedId ? `${path}/${selectedId}` : null,
  );
  const current = useScopedResource<PriceListEditionPage>(
    visible && detail.data
      ? `${path}?${new URLSearchParams({ code: detail.data.code, pageSize: "1" })}`
      : null,
  );
  const canRevise = canPublish && current.data?.items[0]?.id === selectedId;
  return (
    <div className={styles.stack}>
      {canPublish && (
        <div>
          <Button type="button" onClick={() => setEditor({ previous: null })}>
            {L("Preisliste anlegen", "New price list")}
          </Button>
        </div>
      )}
      <form
        className={styles.actions}
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setSelectedId(null);
          setAppliedCodeFilter(codeFilter.trim().toUpperCase());
        }}
      >
        <label className={styles.field}>
          <span className="field-label">
            {L("Preislistencode filtern", "Filter by price list code")}
          </span>
          <Input
            value={codeFilter}
            maxLength={32}
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,31}"
            onChange={(event) => setCodeFilter(event.target.value)}
          />
        </label>
        <Button type="submit" variant="outline">
          {L("Preislisten filtern", "Filter price lists")}
        </Button>
      </form>
      {editions.error && (
        <Alert kind="error">{editionError(editions.error, locale)}</Alert>
      )}
      {editions.loading && (
        <Loading
          label={L("Preislisten werden geladen …", "Loading price lists…")}
        />
      )}
      {editions.data?.total === 0 && (
        <Empty title={L("Keine Preislisten", "No price lists")} />
      )}
      {editions.data && editions.data.items.length > 0 && (
        <>
          <SupplierEmbeddedTable
            enabled={studioEnabled}
            definition={supplierPriceListsTable}
            supplierId={supplierId}
            section="price-lists"
            rows={editions.data.items}
            rowId={(row) => row.id}
            selectedId={selectedId}
            cell={(row, id) => {
              if (id === "revision")
                return (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={selectedId === row.id}
                    onClick={() => setSelectedId(row.id)}
                  >
                    {L("Fassung", "Edition")} {row.revision}
                  </Button>
                );
              if (
                id === "code" ||
                id === "name" ||
                id === "currency" ||
                id === "validFrom" ||
                id === "validUntil" ||
                id === "entryCount"
              )
                return row[id];
              return null;
            }}
            fallback={
              <ul
                className={styles.sourceList}
                aria-label={L("Preislistenfassungen", "Price list editions")}
              >
                {editions.data.items.map((row) => (
                  <li className={styles.sourceRow} key={row.id}>
                    <span>
                      {row.code} · {row.name} · {row.currency}
                      {` · ${row.validFrom}${row.validUntil ? ` – ${row.validUntil}` : ""}`}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-pressed={selectedId === row.id}
                      onClick={() => setSelectedId(row.id)}
                    >
                      {L("Fassung", "Edition")} {row.revision}
                    </Button>
                  </li>
                ))}
              </ul>
            }
          />
          <Pager
            page={page}
            total={editions.data.total}
            pageSize={editionPageSize}
            change={setPage}
            locale={locale}
          />
        </>
      )}
      {detail.loading && selectedId && (
        <Loading label={L("Fassung wird geladen …", "Loading edition…")} />
      )}
      {detail.error && (
        <Alert kind="error">{editionError(detail.error, locale)}</Alert>
      )}
      {detail.data && (
        <section
          className={styles.stack}
          aria-label={L("Veröffentlichte Preisliste", "Published price list")}
        >
          <div className={styles.sourceRow}>
            <div className={styles.field}>
              <h3>
                {detail.data.name} · {L("Fassung", "Edition")}{" "}
                {detail.data.revision}
              </h3>
              <span>
                {detail.data.currency} · {detail.data.validFrom}
                {detail.data.validUntil ? ` – ${detail.data.validUntil}` : ""}
              </span>
            </div>
            {canRevise && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditor({ previous: detail.data })}
              >
                {L("Neue Fassung", "New edition")}
              </Button>
            )}
          </div>
          <ul
            className={styles.sourceList}
            aria-label={L("Preislistenpositionen", "Price list entries")}
          >
            {detail.data.entries.map(({ sourceId, supplierSku, price }) => {
              const query = new URLSearchParams({
                supplier: supplierId,
                source: sourceId,
                price: price.id,
              });
              return (
                <li key={price.id} className={styles.sourceRow}>
                  <div className={styles.field}>
                    <Link
                      href={`/p/${encodeURIComponent(project.id)}/purchasing?${query}`}
                    >
                      {supplierSku}
                    </Link>
                    <span>
                      {price.net} {price.currency} / {price.unitCode}
                    </span>
                    {price.conditions && (
                      <details>
                        <summary>{L("Konditionen", "Conditions")}</summary>
                        <SupplierPriceConditions
                          price={price}
                          locale={locale}
                        />
                      </details>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {canPublish && editor && (
        <PublishDialog
          path={path}
          scope={scope}
          previous={editor.previous}
          visible={visible}
          locale={locale}
          close={() => setEditor(null)}
          onPublished={(edition) => {
            setEditor(null);
            setPage(1);
            setSelectedId(edition.id);
            editions.refresh();
            current.refresh();
          }}
        />
      )}
    </div>
  );
}

function PublishDialog({
  path,
  scope,
  previous,
  visible,
  locale,
  close,
  onPublished,
}: {
  path: string;
  scope: string;
  previous: PriceListEdition | null;
  visible: boolean;
  locale: Locale;
  close: () => void;
  onPublished: (edition: PriceListEdition) => void;
}) {
  const L = label(locale);
  const entryPicker = useId();
  const [code, setCode] = useState(previous?.code ?? "");
  const [name, setName] = useState(previous?.name ?? "");
  const [currency, setCurrency] = useState(previous?.currency ?? "EUR");
  const [from, setFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [until, setUntil] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [sourcePage, setSourcePage] = useState(1);
  const [sourceId, setSourceId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef<{ payload: string; id: string } | null>(null);
  const lock = useRef(false);
  const sources = useScopedResource<Page<SupplierSource>>(
    visible
      ? `${scope}/sources?page=${sourcePage}&pageSize=${sourcePageSize}`
      : null,
  );
  const choices =
    sources.data?.items.filter(
      (source) =>
        source.active && !lines.some((line) => line.source.id === source.id),
    ) ?? [];
  const selected = choices.find(({ id }) => id === sourceId);

  function addLine() {
    if (!selected || lines.length >= 50) return;
    const priorPrice = previous?.entries.find(
      ({ sourceId }) => sourceId === selected.id,
    )?.price;
    setLines([
      ...lines,
      {
        source: selected,
        unitCode:
          priorPrice?.unitCode ??
          selected.packagingUnit?.unitCode ??
          selected.article.baseUnitCode ??
          "",
        net: priorPrice?.net ?? "",
        conditions: priorPrice
          ? priceConditionsDraft(priorPrice.conditions)
          : emptyPriceConditions,
      },
    ]);
    setSourceId("");
  }

  function updateLine(source: SupplierSource, value: Line) {
    setLines((current) =>
      current.map((line) => (line.source.id === source.id ? value : line)),
    );
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    setError(null);
    const entries: PublishPriceListEdition["entries"] = [];
    for (const { source, unitCode, net, conditions: draft } of lines) {
      const result = serializePriceConditions(draft, locale);
      if (result.error) {
        setError(`${source.supplierSku} · ${result.error}`);
        return;
      }
      entries.push({
        sourceId: source.id,
        expectedSourceVersion: source.version,
        unitCode,
        net: net.trim().replace(",", "."),
        ...(result.conditions ? { conditions: result.conditions } : {}),
      });
    }
    const fields = {
      code,
      name,
      currency,
      validFrom: from,
      validUntil: until || undefined,
      expectedRevision: previous?.revision ?? null,
      entries,
    };
    const payload = JSON.stringify(fields);
    if (attempted.current?.payload !== payload)
      attempted.current = { payload, id: crypto.randomUUID() };
    const result = publishPriceListEdition.safeParse({
      requestId: attempted.current.id,
      ...fields,
    });
    if (!result.success) {
      setError(
        L(
          "Prüfe Listencode, Währung, Zeitraum, Einheiten und Nettopreise.",
          "Check the list code, currency, validity, units and net prices.",
        ),
      );
      return;
    }
    lock.current = true;
    setPending(true);
    try {
      onPublished(await post<PriceListEdition>(path, result.data));
    } catch (reason) {
      setError(editionError(reason, locale));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={
        previous
          ? L("Neue Fassung veröffentlichen", "Publish new edition")
          : L("Preisliste veröffentlichen", "Publish price list")
      }
      onClose={() => {
        if (!pending) close();
      }}
    >
      <form className={styles.stack} onSubmit={publish} noValidate>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className="field-label">{L("Listencode", "List code")}</span>
            <Input
              required
              maxLength={32}
              pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,31}"
              value={code}
              readOnly={previous !== null}
              disabled={pending}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Name der Preisliste", "Price list name")}
            </span>
            <Input
              required
              maxLength={160}
              value={name}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">{L("Währung", "Currency")}</span>
            <Input
              required
              minLength={3}
              maxLength={4}
              pattern="[A-Za-z]{3,4}"
              value={currency}
              readOnly={previous !== null}
              disabled={pending}
              onChange={(event) => setCurrency(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">{L("Gültig ab", "Valid from")}</span>
            <Input
              required
              type="date"
              value={from}
              disabled={pending}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Gültig bis einschließlich", "Valid through")}
            </span>
            <Input
              type="date"
              value={until}
              min={from || undefined}
              disabled={pending}
              onChange={(event) => setUntil(event.target.value)}
            />
          </label>
        </div>
        {previous && (
          <p>
            {L(
              "Übernimm nur die Artikel, deren Preise sich ändern. Die übrigen Preisstände gelten weiter.",
              "Add the items whose prices change. Other schedules retain their existing terms.",
            )}
          </p>
        )}
        <div className={styles.search}>
          <label className={styles.field} htmlFor={entryPicker}>
            <span className="field-label">
              {L("Bezugsquelle zur Preisliste", "Source to add to price list")}
            </span>
            <select
              id={entryPicker}
              className="input"
              value={sourceId}
              disabled={pending || sources.loading}
              onChange={(event) => setSourceId(event.target.value)}
            >
              <option value="">
                {L("Bezugsquelle wählen", "Choose source")}
              </option>
              {choices.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.supplierSku} · {source.article.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={pending || !selected || lines.length >= 50}
            onClick={addLine}
          >
            {L("Position hinzufügen", "Add price list entry")}
          </Button>
        </div>
        {sources.error && (
          <Alert kind="error">{purchasingError(sources.error, locale)}</Alert>
        )}
        {!pending && (
          <Pager
            page={sourcePage}
            total={sources.data?.total ?? 0}
            pageSize={sourcePageSize}
            change={(page) => {
              setSourcePage(page);
              setSourceId("");
            }}
            locale={locale}
          />
        )}
        {lines.map((line) => (
          <EditionLine
            key={line.source.id}
            scope={scope}
            line={line}
            pending={pending}
            visible={visible}
            locale={locale}
            onChange={(value) => updateLine(line.source, value)}
            remove={() =>
              setLines((current) =>
                current.filter(({ source }) => source.id !== line.source.id),
              )
            }
          />
        ))}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={pending || lines.length === 0}>
            {L("Veröffentlichen", "Publish")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={close}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditionLine({
  scope,
  line,
  pending,
  visible,
  locale,
  onChange,
  remove,
}: {
  scope: string;
  line: Line;
  pending: boolean;
  visible: boolean;
  locale: Locale;
  onChange: (line: Line) => void;
  remove: () => void;
}) {
  const L = label(locale);
  const options = useScopedResource<z.output<typeof priceOptions>>(
    visible ? `${scope}/sources/${line.source.id}/price-options` : null,
  );
  const units = options.data?.units ?? [];
  return (
    <fieldset className={styles.stack} disabled={pending}>
      <legend>
        {line.source.supplierSku} · {line.source.article.name}
      </legend>
      <div className={styles.search}>
        <label className={styles.field}>
          <span className="field-label">
            {L("Einkaufseinheit", "Purchasing unit")}
          </span>
          <select
            className="input"
            required
            value={line.unitCode}
            disabled={options.loading || !!options.error}
            onChange={(event) =>
              onChange({ ...line, unitCode: event.target.value })
            }
          >
            <option value="">{L("Einheit wählen", "Choose unit")}</option>
            {units.map((unit) => (
              <option key={unit.unitCode} value={unit.unitCode}>
                {unit.unitCode}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className="field-label">{L("Nettopreis", "Net price")}</span>
          <Input
            required
            inputMode="decimal"
            pattern={priceDecimalPattern}
            maxLength={19}
            value={line.net}
            onChange={(event) => onChange({ ...line, net: event.target.value })}
          />
        </label>
        <Button type="button" variant="outline" onClick={remove}>
          {L("Entfernen", "Remove entry")}
        </Button>
      </div>
      {options.error && (
        <Alert kind="error">{purchasingError(options.error, locale)}</Alert>
      )}
      <details>
        <summary>{L("Mengenkonditionen", "Quantity conditions")}</summary>
        <SupplierPriceConditionsEditor
          value={line.conditions}
          locale={locale}
          disabled={pending}
          onChange={(conditions) => onChange({ ...line, conditions })}
        />
      </details>
    </fieldset>
  );
}
