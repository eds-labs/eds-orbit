"use client";

import { useId, useState, type FormEvent } from "react";
import { PricingReferenceChooser } from "@/components/erp/sales-pricing-editors";
import { DateInput } from "@/components/ui/date-field";
import { Button, Field, FieldError, FieldLabel, Input, Select, Status } from "@/components/ui/primitives";
import { decimalToMicros } from "../../../../../packages/money/src/index.ts";
import type { Locale } from "@/lib/i18n";
import type {
  ArticlePagePricing, ArticlePriceCells, ArticlePriceColumn,
} from "../../../../../packages/schemas/src/inventory-table-pricing.ts";
import {
  salesPriceCurrency,
  salesPriceDay,
  type SalesPriceListRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import {
  studioTableFilterValues,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table.ts";
import { parsePricingTax } from "./article-pricing-context";
import styles from "./inventory.module.css";

type PriceContext = {
  priceOn?: string;
  priceCurrency?: ArticlePagePricing["currency"];
  priceListId?: string;
  priceTaxBasisPoints?: number;
};

export const articlePriceContextIds = [
  "priceOn", "priceCurrency", "priceListId", "priceTaxBasisPoints",
] as const;

export function articleTablePriceContext(layout: StudioTableLayout | undefined): PriceContext {
  if (!layout) return {};
  const values = studioTableFilterValues(layout);
  const day = salesPriceDay.safeParse(values.priceOn);
  const currency = salesPriceCurrency.safeParse(values.priceCurrency);
  const tax = values.priceTaxBasisPoints;
  return {
    ...(day.success && { priceOn: day.data }),
    ...(currency.success && { priceCurrency: currency.data }),
    ...(typeof values.priceListId === "string" && { priceListId: values.priceListId }),
    ...(typeof tax === "number" && Number.isInteger(tax) && tax >= 0 && tax <= 10_000 && {
      priceTaxBasisPoints: tax,
    }),
  };
}

export function changeArticleTablePriceContext(layout: StudioTableLayout, context: PriceContext) {
  const filters = layout.filters.filter(({ id }) =>
    !articlePriceContextIds.some((key) => key === id),
  );
  for (const id of articlePriceContextIds) {
    const value = context[id];
    if (value !== undefined) filters.push({ id, visible: true, value: { operator: "equals", value } });
  }
  return { ...layout, filters };
}

const labels = {
  not_selected: ["Preisliste auswählen", "Select a price list"],
  missing: ["Preisliste fehlt", "Price list missing"],
  archived: ["Preisliste archiviert", "Price list archived"],
  unavailable: ["Preisliste für Datum oder Währung nicht verfügbar", "Price list unavailable for this date or currency"],
  resolved: ["Ermittelt", "Resolved"],
  unresolved: ["Nicht hinterlegt", "Unconfigured"],
  conflict: ["Preiskonflikt", "Price conflict"],
  not_available: ["Nicht verfügbar", "Unavailable"],
  approval_required: ["Freigabe erforderlich", "Approval required"],
  standard: ["Standardpreis", "Standard price"],
  list: ["Preisliste", "Price list"],
  derived: ["Listenformel", "List formula"],
} as const;

const listReference = ({ listId, code, name }: SalesPriceListRevision) => ({ id: listId, code, name });

export function ArticlePriceContextControls({
  projectId, context, pricing, columns, locale, busy, readOnly, onApply,
}: {
  projectId: string;
  context: PriceContext;
  pricing?: ArticlePagePricing | undefined;
  columns: readonly ArticlePriceColumn[];
  locale: Locale;
  busy: boolean;
  readOnly?: boolean;
  onApply: (next: PriceContext) => void;
}) {
  const id = useId();
  const [day, setDay] = useState(context.priceOn ?? "");
  const [currency, setCurrency] = useState(context.priceCurrency ?? "EUR");
  const [listId, setListId] = useState(context.priceListId ?? "");
  const [tax, setTax] = useState(context.priceTaxBasisPoints === undefined ? "" : String(context.priceTaxBasisPoints / 100));
  const [invalid, setInvalid] = useState(false);
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const showList = columns.includes("selectedListNet");
  const showTax = columns.includes("saleGross");
  const listUnavailable = showList && pricing?.listStatus && pricing.listStatus !== "available"
    ? labels[pricing.listStatus][locale === "de" ? 0 : 1] : undefined;
  const listOn = day || pricing?.on;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const points = parsePricingTax(tax);
    if (showTax && points === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onApply({
      priceOn: day || undefined,
      priceCurrency: currency,
      priceListId: showList ? listId || undefined : context.priceListId,
      priceTaxBasisPoints: showTax ? points ?? undefined : context.priceTaxBasisPoints,
    });
  }

  return (
    <>
      {!readOnly && <form className={styles.filters} onSubmit={apply}>
        <Field className={styles.searchField}>
          <FieldLabel htmlFor={`${id}-day`}>{L("Preisstichtag", "Price effective on")}</FieldLabel>
          <DateInput id={`${id}-day`} locale={locale} value={day} onChange={(event) => setDay(event.target.value)} />
        </Field>
        <Field className={styles.searchField}>
          <FieldLabel htmlFor={`${id}-currency`}>{L("Preiswährung", "Price currency")}</FieldLabel>
          <Select id={`${id}-currency`} value={currency} onChange={(event) => setCurrency(salesPriceCurrency.parse(event.target.value))}>
            {salesPriceCurrency.options.map((code) => <option key={code}>{code}</option>)}
          </Select>
        </Field>
        {showTax && (
          <Field className={styles.searchField}>
            <FieldLabel htmlFor={`${id}-tax`}>{L("Steuersatz für Bruttovorschau (%)", "Tax rate for gross preview (%)")}</FieldLabel>
            <Input
              id={`${id}-tax`}
              inputMode="decimal"
              maxLength={6}
              value={tax}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${id}-tax-error` : undefined}
              onChange={(event) => {
                setTax(event.currentTarget.value);
                setInvalid(false);
              }}
            />
            {invalid && (
              <FieldError id={`${id}-tax-error`} role="alert">
                {L("Steuersatz ist ungültig.", "Enter a valid tax rate.")}
              </FieldError>
            )}
          </Field>
        )}
        {showList && (
          <PricingReferenceChooser
            name={L("Preisliste", "Price list")}
            path={`/projects/${encodeURIComponent(projectId)}/sales/pricing/lists`}
            params={{ currency, ...(listOn && { on: listOn }) }}
            value={listId}
            onChange={setListId}
            toRef={listReference}
            L={L}
          />
        )}
        <div className={styles.searchActions}>
          <Button type="submit" variant="secondary" disabled={busy}>{L("Preisbezug anwenden", "Apply price context")}</Button>
        </div>
      </form>}
      {listUnavailable && (
        <span role="status">
          <Status value="review" label={listUnavailable} />
        </span>
      )}
    </>
  );
}

export function ArticlePriceCell({
  id, prices, pricing, locale,
}: {
  id: ArticlePriceColumn;
  prices?: ArticlePriceCells | undefined;
  pricing?: ArticlePagePricing | undefined;
  locale: Locale;
}) {
  const label = (state: keyof typeof labels) => labels[state][locale === "de" ? 0 : 1];
  if (id === "selectedListNet" && pricing?.listStatus && pricing.listStatus !== "available")
    return <span>{label(pricing.listStatus)}</span>;
  if (id === "priceStatus" && prices?.priceStatus)
    return <span>{label(prices.priceStatus)}</span>;
  if (id === "priceSource" && prices?.priceSource && pricing)
    return <span>{pricing.currency} · {label(prices.priceSource)}</span>;
  const value = prices?.[id];
  if (value == null || !pricing)
    return <span aria-label={locale === "de" ? "Kein Wert" : "No value"}>—</span>;
  const language = locale === "de" ? "de-DE" : "en-GB";
  const formatter = new Intl.NumberFormat(language);
  const [whole, fraction] = value.split(".");
  const trim = fraction?.replace(/0+$/, "");
  const decimal = formatter.formatToParts(1.5).find(({ type }) => type === "decimal")?.value;
  const formatted = formatter.format(whole === "-0" ? -0 : BigInt(whole!)) + (trim ? `${decimal}${trim}` : "");
  return <span>{formatted} {id === "marginPercent" ? "%" : pricing.currency}</span>;
}

const pageFilters = ["all", "present", "missing", "zero"] as const;
type PagePriceFilter = (typeof pageFilters)[number];
export type PagePriceComparison = {
  column: ArticlePriceColumn | "";
  order: "" | "asc" | "desc";
  filter: PagePriceFilter;
};
export const defaultPagePriceComparison: PagePriceComparison = { column: "", order: "", filter: "all" };

export function compareArticlePagePrices<Row extends { prices?: ArticlePriceCells }>(
  rows: Row[],
  allowedColumns: readonly ArticlePriceColumn[],
  comparison: PagePriceComparison,
) {
  const { column, order, filter } = comparison;
  if (!column || !allowedColumns.includes(column)) return rows;
  const numeric = column !== "priceStatus" && column !== "priceSource";
  function value(row: Row) {
    const cell = row.prices?.[column as ArticlePriceColumn];
    if (cell == null) return null;
    if (!numeric) return cell;
    return cell.startsWith("-") ? -decimalToMicros(cell.slice(1)) : decimalToMicros(cell);
  }
  const filtered = filter === "all" ? rows.slice() : rows.filter((row) => {
    const current = value(row);
    if (filter === "missing") return current === null;
    if (filter === "zero") return current === 0n;
    return current !== null;
  });
  if (!order) return filtered;
  return filtered.sort((left, right) => {
    const a = value(left);
    const b = value(right);
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return (a < b ? -1 : 1) * (order === "desc" ? -1 : 1);
  });
}

export function ArticlePriceComparisonControls({
  columns, comparison, onChange, locale, rowsShown, pageRows,
}: {
  columns: readonly { id: ArticlePriceColumn; label: string }[];
  comparison: PagePriceComparison;
  onChange: (comparison: PagePriceComparison) => void;
  locale: Locale;
  rowsShown: number;
  pageRows: number;
}) {
  const id = useId();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const column = columns.some(({ id }) => id === comparison.column) ? comparison.column : "";
  const filterLabels = {
    all: L("Alle Werte", "All values"),
    present: L("Vorhanden", "Present"),
    missing: L("Ohne Wert", "Missing"),
    zero: L("Nullbetrag", "Zero amount"),
  } satisfies Record<PagePriceFilter, string>;
  return (
    <>
      <div className={styles.filters}>
        <Field className={styles.searchField}>
          <FieldLabel htmlFor={`${id}-column`}>{L("Preisspalte dieser Seite", "Price column on this page")}</FieldLabel>
          <Select id={`${id}-column`} value={column} onChange={(event) => {
            const next = columns.find(({ id }) => id === event.target.value);
            onChange({ ...defaultPagePriceComparison, column: next?.id ?? "" });
          }}>
            <option value="">{L("Auswählen", "Select")}</option>
            {columns.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </Field>
        <Field className={styles.searchField}>
          <FieldLabel htmlFor={`${id}-sort`}>{L("Preisreihenfolge dieser Seite", "Price order on this page")}</FieldLabel>
          <Select id={`${id}-sort`} disabled={!column} value={column ? comparison.order : ""} onChange={(event) => {
            const order = event.target.value;
            onChange({ ...comparison, order: order === "asc" || order === "desc" ? order : "" });
          }}>
            <option value="">{L("Artikelreihenfolge", "Article order")}</option>
            <option value="asc">{L("Aufsteigend", "Ascending")}</option>
            <option value="desc">{L("Absteigend", "Descending")}</option>
          </Select>
        </Field>
        <Field className={styles.searchField}>
          <FieldLabel htmlFor={`${id}-filter`}>{L("Preisfilter dieser Seite", "Price filter on this page")}</FieldLabel>
          <Select id={`${id}-filter`} disabled={!column} value={column ? comparison.filter : "all"} onChange={(event) => {
            const filter = pageFilters.find((key) => key === event.target.value);
            if (filter) onChange({ ...comparison, filter });
          }}>
            {pageFilters.filter((key) => key !== "zero" || (column !== "priceStatus" && column !== "priceSource"))
              .map((key) => <option key={key} value={key}>{filterLabels[key]}</option>)}
          </Select>
        </Field>
      </div>
      {column && comparison.filter !== "all" && (
        <p role="status">{L(`${rowsShown} von ${pageRows} auf dieser Seite`, `${rowsShown} of ${pageRows} on this page`)}</p>
      )}
    </>
  );
}
