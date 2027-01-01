"use client";

import { DateField } from "@/components/ui/date-field";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PriceChangeWorkflow } from "@/components/erp/price-change-workflow";
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Input,
  Loading,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { PageHead } from "@/platform/ui/collection";
import { useWorkspace } from "@/components/workspace-context";
import { api, post } from "@/lib/api";
import {
  purchasingPriceCatalogPage,
  purchasingPriceChangeInput,
  purchasingPriceCsvLimit,
  purchasingPriceCsvRows,
  type PurchasingPriceCatalogItem,
  type PurchasingPriceQuery,
  type PurchasingPriceSelection,
} from "../../../../../packages/schemas/src/purchasing-price-changes";
import type { Supplier } from "../../../../../packages/schemas/src/purchasing";
import type { z } from "zod";
import {
  label,
  purchasingError,
  useScopedResource,
  type Page,
} from "./requests";
import {
  emptyPriceConditions,
  serializePriceConditions,
  SupplierPriceConditions,
  SupplierPriceConditionsEditor,
} from "@/components/erp/supplier-price-conditions";
import styles from "./purchasing-price-workspace.module.css";

const endpoint = "/purchasing/price-changes";
const initialFilters = (): PurchasingPriceQuery => ({
  asOf: new Date().toISOString().slice(0, 10),
  status: "current",
});

type Capabilities = { prepare: boolean; approve: boolean; publish: boolean };
type Catalog = z.output<typeof purchasingPriceCatalogPage>;
type ReadyInput = z.output<typeof purchasingPriceChangeInput>;
type CsvExport = { csv: string; rows: number };

function exportFile(csv: string, filename: string) {
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function normalized(input: FormDataEntryValue | null) {
  return String(input ?? "")
    .trim()
    .replace(",", ".");
}

export function PurchasingPriceWorkspace() {
  const { project, locale } = useWorkspace();
  return (
    <PriceWorkspace key={project.id} projectId={project.id} locale={locale} />
  );
}

function PriceWorkspace({
  projectId,
  locale,
}: {
  projectId: string;
  locale: "de" | "en";
}) {
  const L = label(locale);
  const base = `/projects/${projectId}${endpoint}`;
  const capabilities = useScopedResource<Capabilities>(`${base}/capabilities`);
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectQuery, setSelectQuery] = useState(false);
  const [composer, setComposer] = useState<"bulk" | "csv">("bulk");
  const [operation, setOperation] = useState("percent");
  const [conditionMode, setConditionMode] = useState("keep");
  const [conditions, setConditions] = useState(emptyPriceConditions);
  const [prepared, setPrepared] = useState<ReadyInput | null>(null);
  const [csv, setCsv] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [inspected, setInspected] = useState<PurchasingPriceCatalogItem | null>(
    null,
  );
  const query = new URLSearchParams(
    Object.entries({ ...filters, page: String(page), pageSize: "30" }),
  );
  const catalog = useScopedResource<Catalog>(
    capabilities.data ? `${base}/catalog?${query}` : null,
  );
  const suppliers = useScopedResource<Page<Supplier>>(
    capabilities.data
      ? `/projects/${projectId}/purchasing/suppliers?pageSize=100`
      : null,
  );
  const categories = useScopedResource<{ categories: { id: string; name: string }[] }>(
    capabilities.data
      ? `/projects/${projectId}/inventory/articles?pageSize=1`
      : null,
  );
  const itemGroups = useScopedResource<Page<{ id: string; name: string }>>(
    capabilities.data
      ? `/projects/${projectId}/inventory/item-groups?pageSize=100`
      : null,
  );
  const selectCount = selectQuery
    ? (catalog.data?.total ?? 0)
    : selected.length;
  const selection: PurchasingPriceSelection = selectQuery
    ? { kind: "query", query: filters }
    : { kind: "ids", asOf: filters.asOf, ids: selected };

  function updateFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Array.from(
      new FormData(event.currentTarget),
      ([key, value]) => [key, String(value).trim()] as const,
    );
    setFilters(
      Object.fromEntries(
        fields.filter(([, value]) => value !== ""),
      ) as PurchasingPriceQuery,
    );
    setPage(1);
    setSelected([]);
    setSelectQuery(false);
    setPrepared(null);
    setInspected(null);
  }

  function toggle(id: string) {
    setSelectQuery(false);
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((entry) => entry !== id)
        : previous.length < purchasingPriceCsvRows
          ? [...previous, id]
          : previous,
    );
    setPrepared(null);
  }

  async function download(template = false) {
    setDownloading(true);
    setError(null);
    try {
      const file = template
        ? await api<CsvExport>(`${base}/template`)
        : await post<CsvExport>(`${base}/export`, { selection });
      exportFile(
        file.csv,
        template
          ? "orbit-purchasing-price-template-v1.csv"
          : "orbit-purchasing-prices-v1.csv",
      );
    } catch (problem) {
      setError(purchasingError(problem, locale));
    } finally {
      setDownloading(false);
    }
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > purchasingPriceCsvLimit) {
      setError(
        L(
          "Die CSV-Datei darf höchstens 256 KiB groß sein.",
          "The CSV file can be at most 256 KiB.",
        ),
      );
      return;
    }
    try {
      setCsv(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        ),
      );
      setPrepared(null);
      setError(null);
    } catch {
      setError(L("Wähle eine UTF-8-Datei.", "Choose a UTF-8 file."));
    }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const data = new FormData(event.currentTarget);
    const value = normalized(data.get("amount"));
    const adjusted = operation === "add" || operation === "subtract";
    const percentage = /^(-?)(\d{1,4})(?:\.(\d{1,2}))?$/.exec(value);
    const percent = percentage
      ? Number(percentage[2] + (percentage[3] ?? "").padEnd(2, "0")) *
        (percentage[1] ? -1 : 1)
      : NaN;
    const parsedConditions = serializePriceConditions(conditions, locale);
    if (
      composer === "bulk" &&
      conditionMode === "replace" &&
      parsedConditions.error
    ) {
      setError(parsedConditions.error);
      return;
    }
    const candidate = purchasingPriceChangeInput.safeParse(
      composer === "csv"
        ? { kind: "csv", csv }
        : {
            kind: "bulk",
            selection,
            operation: {
              amount:
                operation === "keep"
                  ? { kind: "keep" }
                  : operation === "percent"
                    ? { kind: "percent", basisPoints: percent }
                    : adjusted
                      ? {
                          kind: "adjust",
                          net: value,
                          subtract: operation === "subtract",
                        }
                      : { kind: "fixed", net: value },
              validFrom: data.get("validFrom") || undefined,
              validUntil:
                data.get("validUntil") ||
                (data.get("clearEnd") === "on" ? null : undefined),
              rounding: data.get("rounding"),
              conditions:
                conditionMode === "replace"
                  ? (parsedConditions.conditions ?? null)
                  : conditionMode === "clear"
                    ? null
                    : undefined,
              edition:
                data.get("editionCode") || data.get("editionName")
                  ? {
                      code: data.get("editionCode"),
                      name: data.get("editionName"),
                    }
                  : undefined,
            },
          },
    );
    if (!candidate.success) {
      setError(
        L(
          "Prüfe Auswahl, Preise, Daten und Listenfelder.",
          "Check the selection, prices, dates and list fields.",
        ),
      );
      setPrepared(null);
      return;
    }
    setPrepared(candidate.data);
  }

  return (
    <div className={styles.workspace}>
      <PageHead title={L("Einkaufspreislisten", "Purchase price lists")} description="" />
      {capabilities.error ? (
        <Alert kind="error">
          {purchasingError(capabilities.error, locale)}
        </Alert>
      ) : !capabilities.data ? (
        <Loading />
      ) : (
        <>
          <section
            className={styles.card}
            aria-label={L("Einkaufspreise", "Purchase prices")}
          >
            <form className={styles.fields} onSubmit={updateFilters}>
              <label>
                {L("Artikel, SKU oder Lieferant", "Article, SKU or supplier")}
                <Input name="q" maxLength={100} defaultValue={filters.q} />
              </label>
              <label>
                {L("Lieferant", "Supplier")}
                <Select name="supplierId" defaultValue={filters.supplierId}>
                  <option value="">{L("Alle", "All")}</option>
                  {suppliers.data?.items.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {L("Kategorie", "Category")}
                <Select name="categoryId" defaultValue={filters.categoryId}>
                  <option value="">{L("Alle", "All")}</option>
                  {categories.data?.categories.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {L("Artikelgruppe", "Item group")}
                <Select name="itemGroupId" defaultValue={filters.itemGroupId}>
                  <option value="">{L("Alle", "All")}</option>
                  {itemGroups.data?.items.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {L("Preislistencode", "Price list code")}
                <Input
                  name="listCode"
                  maxLength={32}
                  defaultValue={filters.listCode}
                />
              </label>
              <label>
                {L("Währung", "Currency")}
                <Select name="currency" defaultValue={filters.currency}>
                  <option value="">{L("Alle", "All")}</option>
                  {["EUR", "USD", "GBP", "CHF", "USDC"].map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </Select>
              </label>
              <label>
                {L("Einheitencode", "Unit code")}
                <Input
                  name="unitCode"
                  maxLength={32}
                  defaultValue={filters.unitCode}
                />
              </label>
              <DateField
                label={L("Stichtag", "Reference date")}
                locale={locale}
                name="asOf"
                defaultValue={filters.asOf}
                required
              />
              <label>
                {L("Status", "Status")}
                <Select name="status" defaultValue={filters.status}>
                  <option value="">{L("Alle", "All")}</option>
                  <option value="current">{L("Aktuell", "Current")}</option>
                  <option value="future">{L("Zukünftig", "Future")}</option>
                  <option value="historical">
                    {L("Historisch", "Historical")}
                  </option>
                  <option value="archived">
                    {L("Archiviert", "Archived")}
                  </option>
                </Select>
              </label>
              <div className={styles.actions}>
                <Button type="submit">{L("Filtern", "Apply filters")}</Button>
              </div>
            </form>

            <div className={styles.actions}>
              <span aria-live="polite">
                {L(`${selectCount} ausgewählt`, `${selectCount} selected`)}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={
                  catalog.loading ||
                  !catalog.data?.total ||
                  catalog.data.total > purchasingPriceCsvRows
                }
                aria-pressed={selectQuery}
                onClick={() => {
                  setSelectQuery(!selectQuery);
                  setSelected([]);
                  setPrepared(null);
                }}
              >
                {L("Gefilterte Treffer auswählen", "Select filtered results")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!selectCount}
                onClick={() => {
                  setSelected([]);
                  setSelectQuery(false);
                  setPrepared(null);
                }}
              >
                {L("Auswahl aufheben", "Clear selection")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!selectCount || downloading}
                onClick={() => void download()}
              >
                {L("Auswahl exportieren", "Export selection")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={downloading}
                onClick={() => void download(true)}
              >
                {L("CSV-Vorlage", "CSV template")}
              </Button>
            </div>

            {catalog.error ? (
              <Alert kind="error">
                {purchasingError(catalog.error, locale)}
              </Alert>
            ) : !catalog.data ? (
              <Loading />
            ) : !catalog.data.items.length ? (
              <Empty
                title={L(
                  "Keine passenden Einkaufspreise.",
                  "No matching purchase prices.",
                )}
              />
            ) : (
              <div
                className={styles.table}
                tabIndex={0}
                role="region"
                aria-label={L("Tabelle Einkaufspreise", "Purchase price table")}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{L("Auswahl", "Select")}</th>
                      <th scope="col">{L("Artikel", "Article")}</th>
                      <th scope="col">{L("Lieferant", "Supplier")}</th>
                      <th scope="col">{L("Preis", "Price")}</th>
                      <th scope="col">{L("Gültigkeit", "Validity")}</th>
                      <th scope="col">{L("Status", "Status")}</th>
                      <th scope="col">{L("Preisliste", "Price list")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalog.data.items.map((row) => (
                      <tr key={row.price.id}>
                        <td>
                          <Checkbox
                            checked={
                              selectQuery || selected.includes(row.price.id)
                            }
                            disabled={selectQuery}
                            aria-label={L(
                              `${row.sku}, Revision ${row.price.sourceVersion} auswählen`,
                              `Select ${row.sku}, revision ${row.price.sourceVersion}`,
                            )}
                            onChange={() => toggle(row.price.id)}
                          />
                        </td>
                        <th scope="row">
                          <Button
                            variant="ghost"
                            type="button"
                            onClick={() => setInspected(row)}
                          >
                            {row.sku} · {row.articleName}
                          </Button>
                        </th>
                        <td>{row.supplierName}</td>
                        <td>
                          {row.price.net} {row.price.currency} /{" "}
                          {row.price.unitCode}
                        </td>
                        <td>
                          {row.price.validFrom} –{" "}
                          {row.price.validUntil ?? L("offen", "open")}
                        </td>
                        <td>
                          {
                            {
                              current: L("Aktuell", "Current"),
                              future: L("Zukünftig", "Future"),
                              historical: L("Historisch", "Historical"),
                              archived: L("Archiviert", "Archived"),
                            }[row.status]
                          }
                        </td>
                        <td>{row.price.priceList?.code ?? "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {catalog.data && catalog.data.total > catalog.data.pageSize && (
              <nav
                className={styles.actions}
                aria-label={L("Seitennavigation", "Pagination")}
              >
                <Button
                  type="button"
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {L("Zurück", "Previous")}
                </Button>
                <span>
                  {L("Seite", "Page")} {page} /{" "}
                  {Math.ceil(catalog.data.total / catalog.data.pageSize)}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={page * catalog.data.pageSize >= catalog.data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {L("Weiter", "Next")}
                </Button>
              </nav>
            )}
          </section>

          {inspected && (
            <section
              className={styles.card}
              aria-label={L("Preisrevision", "Price revision")}
            >
              <h2>
                {inspected.sku} · {L("Revision", "Revision")}{" "}
                {inspected.price.sourceVersion}
              </h2>
              <p>
                {inspected.price.validFrom} –{" "}
                {inspected.price.validUntil ?? L("offen", "open")} ·{" "}
                {inspected.price.net} {inspected.price.currency}
              </p>
              {inspected.price.reason && <p>{inspected.price.reason}</p>}
              {inspected.price.actorId && (
                <p>
                  {L("Bearbeiter", "Actor")} {inspected.price.actorId}
                </p>
              )}
              <SupplierPriceConditions
                price={inspected.price}
                locale={locale}
              />
              <Link
                href={`/p/${projectId}/purchasing?${new URLSearchParams({
                  supplier: inspected.supplierId,
                  section: "sources",
                  source: inspected.sourceId,
                  price: inspected.price.id,
                })}`}
              >
                {L("Zur Bezugsquelle und Historie", "Open source and history")}
              </Link>
            </section>
          )}

          {capabilities.data.prepare && (
            <section className={styles.card}>
              <div className={styles.actions}>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={composer === "bulk"}
                  onClick={() => {
                    setComposer("bulk");
                    setPrepared(null);
                  }}
                >
                  {L("Massenbearbeitung", "Bulk edit")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={composer === "csv"}
                  onClick={() => {
                    setComposer("csv");
                    setPrepared(null);
                  }}
                >
                  {L("CSV-Import", "CSV import")}
                </Button>
              </div>
              <form onSubmit={prepare} onChange={() => setPrepared(null)}>
                {composer === "csv" ? (
                  <div className={styles.fields}>
                    <label>
                      {L("CSV-Datei", "CSV file")}
                      <Input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(event) =>
                          void upload(event.target.files?.[0])
                        }
                      />
                    </label>
                    <label>
                      {L("CSV-Zeilen", "CSV rows")}
                      <Textarea
                        value={csv}
                        maxLength={purchasingPriceCsvLimit}
                        onChange={(event) => setCsv(event.target.value)}
                      />
                    </label>
                  </div>
                ) : (
                  <>
                    <div className={styles.fields}>
                      <label>
                        {L("Preisänderung", "Price adjustment")}
                        <Select
                          value={operation}
                          onChange={(event) => setOperation(event.target.value)}
                        >
                          <option value="percent">
                            {L("Prozentänderung", "Percentage change")}
                          </option>
                          <option value="fixed">
                            {L("Absoluter Preis", "Absolute price")}
                          </option>
                          <option value="add">
                            {L("Fester Aufschlag", "Fixed increase")}
                          </option>
                          <option value="subtract">
                            {L("Fester Abschlag", "Fixed decrease")}
                          </option>
                          <option value="keep">
                            {L("Betrag beibehalten", "Keep amount")}
                          </option>
                        </Select>
                      </label>
                      {operation !== "keep" && (
                        <label>
                          {operation === "percent"
                            ? L("Prozent", "Percentage")
                            : L("Nettobetrag", "Net amount")}
                          <Input name="amount" inputMode="decimal" required />
                        </label>
                      )}
                      <DateField
                        label={L("Gültig ab", "Valid from")}
                        locale={locale}
                        name="validFrom"
                      />
                      <DateField
                        label={L("Gültig bis", "Valid until")}
                        locale={locale}
                        name="validUntil"
                      />
                      <label className={styles.checkbox}>
                        <Checkbox name="clearEnd" />
                        {L("Enddatum entfernen", "Remove end date")}
                      </label>
                      <label>
                        {L("Rundung", "Rounding")}
                        <Select name="rounding">
                          <option value="native">
                            {L("Einkaufspräzision", "Purchase precision")}
                          </option>
                          <option value="currency">
                            {L("Währungsstellen", "Currency decimals")}
                          </option>
                          <option value="end90">
                            {L("Auf Endung .90", "Up to .90")}
                          </option>
                          <option value="end99">
                            {L("Auf Endung .99", "Up to .99")}
                          </option>
                        </Select>
                      </label>
                      <label>
                        {L("Staffeln und Konditionen", "Tiers and conditions")}
                        <Select
                          value={conditionMode}
                          onChange={(event) =>
                            setConditionMode(event.target.value)
                          }
                        >
                          <option value="keep">
                            {L(
                              "Vorhandene Regeln verwenden",
                              "Use existing rules",
                            )}
                          </option>
                          <option value="replace">
                            {L("Ersetzen", "Replace")}
                          </option>
                          <option value="clear">
                            {L("Entfernen", "Remove")}
                          </option>
                        </Select>
                      </label>
                      <label>
                        {L("Ziel-Preislistencode", "Target price list code")}
                        <Input name="editionCode" maxLength={32} />
                      </label>
                      <label>
                        {L("Name der Zielliste", "Target list name")}
                        <Input name="editionName" maxLength={160} />
                      </label>
                    </div>
                    {conditionMode === "replace" && (
                      <SupplierPriceConditionsEditor
                        value={conditions}
                        onChange={(next) => {
                          setConditions(next);
                          setPrepared(null);
                        }}
                        disabled={false}
                        locale={locale}
                      />
                    )}
                  </>
                )}
                <Button
                  type="submit"
                  disabled={
                    composer === "csv"
                      ? !csv.trim()
                      : !selectCount || selectCount > purchasingPriceCsvRows
                  }
                >
                  {L(
                    "Eingaben für Vorschau übernehmen",
                    "Use input for preview",
                  )}
                </Button>
              </form>
            </section>
          )}

          {error && <Alert kind="error">{error}</Alert>}
          <PriceChangeWorkflow
            projectId={projectId}
            base={endpoint}
            input={prepared}
            locale={locale}
            canPrepare={capabilities.data.prepare}
            canApprove={capabilities.data.approve}
            canPublish={capabilities.data.publish}
            onPublished={catalog.refresh}
          />
        </>
      )}
    </div>
  );
}
